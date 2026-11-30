import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CostsService } from '../costs/costs.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { wordsToLines } from '../processing/timeline.js';
import { applyDetections } from './ad-rules.js';
import type { DetectionCallback, DetectionRequest } from './detection.types.js';
import { windowStart } from './window.js';

/** A pass without callback after this long is considered lost. */
const PASS_TIMEOUT_MS = 180_000;

type StationRun = {
  inFlight?: { passId: string; since: number; final: boolean };
  /** New words arrived while a pass was in flight. */
  pending: boolean;
  transcriptionDone: boolean;
};

/**
 * Drives the detection passes of each session/station: at most one pass in flight,
 * a new pass as soon as new words arrived, a final pass once the transcription is complete.
 * In V1 this state lives in memory (no queue); sessions interrupted by a restart are failed.
 */
@Injectable()
export class DetectionService {
  private readonly logger = new Logger(DetectionService.name);
  private readonly runs = new Map<string, StationRun>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly costs: CostsService,
    private readonly config: ConfigService,
  ) {}

  private run(sessionId: string, station: string): StationRun {
    const key = `${sessionId}/${station}`;
    let r = this.runs.get(key);
    if (!r) {
      r = { pending: false, transcriptionDone: false };
      this.runs.set(key, r);
    }
    return r;
  }

  /** Called after every transcribed chunk. */
  async onNewWords(sessionId: string, station: string) {
    const r = this.run(sessionId, station);
    if (r.inFlight && Date.now() - r.inFlight.since < PASS_TIMEOUT_MS) {
      r.pending = true;
      return;
    }
    await this.startPass(sessionId, station);
  }

  /** Called once every chunk is transcribed: triggers the final pass. */
  async onTranscriptionDone(sessionId: string, station: string) {
    this.run(sessionId, station).transcriptionDone = true;
    await this.onNewWords(sessionId, station);
  }

  private async startPass(sessionId: string, station: string) {
    const r = this.run(sessionId, station);
    r.pending = false;
    const final = r.transcriptionDone;

    const state = await this.prisma.detectorState.findUnique({
      where: { sessionId_station: { sessionId, station } },
    });
    const settledMs = state?.settledMs ?? 0;
    const firstOpen = await this.prisma.ad.findFirst({
      where: { sessionId, station, status: 'open' },
      orderBy: { startMs: 'asc' },
    });
    const last = await this.prisma.transcriptWord.findFirst({
      where: { sessionId, station },
      orderBy: { endMs: 'desc' },
    });
    if (!last) {
      if (final) await this.finishSession(sessionId, station);
      return;
    }
    const windowEndMs = last.endMs;
    const windowStartMs = windowStart({
      settledMs,
      firstOpenAdStartMs: firstOpen?.startMs ?? null,
      windowEndMs,
    });
    const words = await this.prisma.transcriptWord.findMany({
      where: { sessionId, station, startMs: { gte: windowStartMs } },
      orderBy: { startMs: 'asc' },
      select: { word: true, startMs: true, endMs: true },
    });

    const passId = randomUUID();
    const request: DetectionRequest = {
      passId,
      sessionId,
      station,
      windowStartMs,
      windowEndMs,
      final,
      lines: wordsToLines(words).map((l) => ({ startMs: l.startMs, text: l.text })),
    };
    r.inFlight = { passId, since: Date.now(), final };
    try {
      await this.startWorkflow(request);
    } catch (err) {
      r.inFlight = undefined;
      this.logger.error(`Detection pass not started: ${(err as Error).message}`);
      if (final) await this.failSession(sessionId, `Detection unavailable: ${(err as Error).message}`);
    }
  }

  /** Creates and starts an `ad-detection` workflow run on the Mastra server, without waiting. */
  private async startWorkflow(request: DetectionRequest) {
    const base = `${this.config.getOrThrow<string>('AGENTS_URL')}/api/workflows/ad-detection`;
    const runId = encodeURIComponent(request.passId);
    const post = async (path: string, body: unknown) => {
      const res = await fetch(`${base}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`Mastra ${path} HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    };
    await post(`create-run?runId=${runId}`, {});
    await post(`start?runId=${runId}`, { inputData: request });
  }

  /** Callback from the workflow: applies the ad update rules, then chains the next pass. */
  async handleCallback(cb: DetectionCallback) {
    const r = this.run(cb.sessionId, cb.station);
    if (r.inFlight?.passId === cb.passId) r.inFlight = undefined;

    if (cb.result) {
      await this.applyResult(cb, cb.result);
    } else {
      this.logger.error(`Detection pass ${cb.passId} failed: ${cb.error ?? 'unknown error'}`);
    }

    if (r.inFlight) return; // a newer pass is already running
    if (r.pending || (r.transcriptionDone && !cb.final)) {
      await this.startPass(cb.sessionId, cb.station);
    } else if (cb.final) {
      if (cb.result) await this.finishSession(cb.sessionId, cb.station);
      else await this.failSession(cb.sessionId, `Final detection pass failed: ${cb.error ?? ''}`);
    }
  }

  private async applyResult(cb: DetectionCallback, result: NonNullable<DetectionCallback['result']>) {
    const { sessionId, station } = cb;
    await this.prisma.$transaction(async (tx) => {
      const state = await tx.detectorState.findUnique({
        where: { sessionId_station: { sessionId, station } },
      });
      const existing = await tx.ad.findMany({
        where: {
          sessionId,
          station,
          endMs: { gte: cb.windowStartMs },
          startMs: { lte: cb.windowEndMs },
        },
        select: { id: true, startMs: true, endMs: true, status: true },
      });
      const changes = applyDetections({
        existing,
        detected: result.ads,
        windowStartMs: cb.windowStartMs,
        windowEndMs: cb.windowEndMs,
        settledMs: state?.settledMs ?? 0,
      });
      for (const c of changes) {
        const data = { ...c.data, langfuseTraceId: result.traceId ?? null };
        if (c.kind === 'create') await tx.ad.create({ data: { ...data, sessionId, station } });
        else await tx.ad.update({ where: { id: c.id }, data });
      }
      // The settled point only moves forward and never past the transcript.
      const settledMs = Math.max(
        state?.settledMs ?? 0,
        Math.min(result.settledMs, cb.windowEndMs),
      );
      await tx.detectorState.upsert({
        where: { sessionId_station: { sessionId, station } },
        create: { sessionId, station, settledMs, lastPassAt: new Date() },
        update: { settledMs, lastPassAt: new Date() },
      });
    });
    await this.costs.recordDetection(
      sessionId,
      result.usage.model,
      result.usage.inputTokens,
      result.usage.outputTokens,
    );
  }

  /** End of audio: an ad still open is cut by the end of the file. */
  private async finishSession(sessionId: string, station: string) {
    await this.prisma.ad.updateMany({
      where: { sessionId, station, status: 'open' },
      data: { status: 'closed' },
    });
    await this.prisma.demoSession.update({ where: { id: sessionId }, data: { status: 'done' } });
    this.runs.delete(`${sessionId}/${station}`);
    this.logger.log(`Session ${sessionId} done`);
  }

  private async failSession(sessionId: string, error: string) {
    await this.prisma.demoSession.update({
      where: { id: sessionId },
      data: { status: 'failed', error },
    });
  }
}
