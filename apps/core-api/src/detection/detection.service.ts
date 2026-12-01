import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { AgentRunsService } from '../agent-runs/agent-runs.service.js';
import { AnalysisService } from '../analysis/analysis.service.js';
import { continuity } from '../chunks/continuity.js';
import { CostsService } from '../costs/costs.service.js';
import { EventsService } from '../events/events.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { wordsToLines } from '../processing/timeline.js';
import { DETECTION_TICK_QUEUE, FINGERPRINT_QUEUE, type DetectionTickJob, type FingerprintJob } from '../queue/queues.js';
import { applyDetections } from './ad-rules.js';
import type { DetectionCallback, DetectionRequest } from './detection.types.js';
import { windowStart } from './window.js';

/** A pass without callback after this long is considered lost. */
const PASS_TIMEOUT_MS = 180_000;
/** Batched passes (x50, x100, uploads): at most one every this long per station. */
const BATCH_INTERVAL_MS = Number(process.env.DETECTION_BATCH_INTERVAL_MS ?? 5_000);
/** Speeds from which passes are batched. */
const BATCH_FROM_SPEED = 50;
/** Largest value of a Postgres int column ("no upper bound" in queries). */
const INT4_MAX = 2_147_483_647;
/** Retry delay after a failed pass. */
const RETRY_MS = 10_000;

/**
 * Drives the detection passes of each session/station, across the API and any number of
 * workers: the state lives in detector_state and a pass is claimed atomically on that row.
 * - at most one pass in flight per station;
 * - a pass only reads the continuous transcript (no hole left by a chunk still in progress);
 * - when the transcript is complete, a final pass closes the station.
 */
@Injectable()
export class DetectionService {
  private readonly logger = new Logger(DetectionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly costs: CostsService,
    private readonly config: ConfigService,
    private readonly events: EventsService,
    private readonly analysis: AnalysisService,
    private readonly agentRuns: AgentRunsService,
    @InjectQueue(DETECTION_TICK_QUEUE) private readonly ticks: Queue<DetectionTickJob>,
    @InjectQueue(FINGERPRINT_QUEUE) private readonly fingerprints: Queue<FingerprintJob>,
  ) {}

  /** Called once a chunk is transcribed, ignored (music) or failed, by any process. */
  async onChunkDone(sessionId: string, station: string) {
    const chunks = await this.prisma.audioChunk.findMany({
      where: { sessionId, station },
      select: { index: true, startMs: true, endMs: true, status: true, last: true },
    });
    const c = continuity(chunks.map((k) => ({ ...k, done: k.status !== 'pending' })));
    await this.prisma.detectorState.upsert({
      where: { sessionId_station: { sessionId, station } },
      create: { sessionId, station },
      update: {},
    });
    // Monotonic update, safe when several workers finish chunks at the same time.
    await this.prisma.$executeRaw`
      UPDATE detector_state
      SET "continuousMs" = GREATEST("continuousMs", ${c.continuousMs}),
          "transcriptionDone" = "transcriptionDone" OR ${c.transcriptionDone}
      WHERE "sessionId" = ${sessionId}::uuid AND station = ${station}`;
    await this.requestPass(sessionId, station);
  }

  /** Starts a pass if there is new transcript and none is in flight (or schedules one). */
  async requestPass(sessionId: string, station: string) {
    const state = await this.prisma.detectorState.findUnique({
      where: { sessionId_station: { sessionId, station } },
    });
    if (!state || state.finished) return;
    const hasWork = state.continuousMs > state.lastWindowEndMs || state.transcriptionDone;
    if (!hasWork) return;

    const interval = await this.minIntervalMs(sessionId);
    const now = Date.now();
    const passId = randomUUID();
    const claimed = await this.prisma.detectorState.updateMany({
      where: {
        sessionId,
        station,
        finished: false,
        OR: [{ inFlightPassId: null }, { inFlightSince: { lt: new Date(now - PASS_TIMEOUT_MS) } }],
        AND: [
          {
            OR: [
              { lastPassStartedAt: null },
              { lastPassStartedAt: { lte: new Date(now - interval) } },
            ],
          },
        ],
      },
      data: { inFlightPassId: passId, inFlightSince: new Date(now), lastPassStartedAt: new Date(now) },
    });
    if (claimed.count === 1) {
      try {
        await this.startPass(sessionId, station, passId);
      } catch (err) {
        // Never leave a claimed pass behind: release it and retry later.
        this.logger.error(`Detection pass ${passId} not started: ${(err as Error).message}`);
        await this.releasePass(sessionId, station, passId, { lastWindowEndMs: 0 });
        await this.scheduleTick(sessionId, station, RETRY_MS);
      }
      return;
    }
    // Not claimed. A pass in flight chains the next one from its callback; otherwise the
    // batching interval blocked it: try again when it elapses.
    const inFlight =
      state.inFlightPassId && state.inFlightSince && now - state.inFlightSince.getTime() < PASS_TIMEOUT_MS;
    if (!inFlight) {
      const since = state.lastPassStartedAt ? now - state.lastPassStartedAt.getTime() : interval;
      await this.scheduleTick(sessionId, station, Math.max(100, interval - since));
    }
  }

  private async scheduleTick(sessionId: string, station: string, delay: number) {
    await this.ticks.add(
      'tick',
      { sessionId, station },
      { delay, jobId: `tick:${sessionId}:${station}`, removeOnComplete: true, removeOnFail: true },
    );
  }

  private async minIntervalMs(sessionId: string) {
    const s = await this.prisma.demoSession.findUnique({
      where: { id: sessionId },
      select: { mode: true, speed: true },
    });
    if (!s) return 0;
    return s.mode === 'upload' || s.speed >= BATCH_FROM_SPEED ? BATCH_INTERVAL_MS : 0;
  }

  private async releasePass(sessionId: string, station: string, passId: string, data = {}) {
    await this.prisma.detectorState.updateMany({
      where: { sessionId, station, inFlightPassId: passId },
      data: { inFlightPassId: null, inFlightSince: null, ...data },
    });
  }

  private async startPass(sessionId: string, station: string, passId: string) {
    const state = await this.prisma.detectorState.findUniqueOrThrow({
      where: { sessionId_station: { sessionId, station } },
    });
    const final = state.transcriptionDone;
    const coveredMs = final ? INT4_MAX : state.continuousMs;
    const last = await this.prisma.transcriptWord.findFirst({
      where: { sessionId, station, startMs: { lt: coveredMs } },
      orderBy: { endMs: 'desc' },
    });
    if (!last) {
      await this.releasePass(sessionId, station, passId, { lastWindowEndMs: state.continuousMs });
      if (final) await this.finishStation(sessionId, station);
      return;
    }
    const firstOpen = await this.prisma.ad.findFirst({
      where: { sessionId, station, status: 'open' },
      orderBy: { startMs: 'asc' },
    });
    const windowEndMs = last.endMs;
    const windowStartMs = windowStart({
      settledMs: state.settledMs,
      firstOpenAdStartMs: firstOpen?.startMs ?? null,
      windowEndMs,
    });
    const words = await this.prisma.transcriptWord.findMany({
      where: { sessionId, station, startMs: { gte: windowStartMs, lt: coveredMs } },
      orderBy: { startMs: 'asc' },
      select: { word: true, startMs: true, endMs: true },
    });
    const request: DetectionRequest = {
      passId,
      sessionId,
      station,
      windowStartMs,
      windowEndMs,
      final,
      lines: await this.withCues(sessionId, station, windowStartMs, coveredMs, wordsToLines(words)),
    };
    await this.prisma.detectorState.update({
      where: { sessionId_station: { sessionId, station } },
      data: { lastWindowEndMs: state.continuousMs },
    });
    try {
      await this.startWorkflow(request);
    } catch (err) {
      this.logger.error(`Detection pass not started: ${(err as Error).message}`);
      await this.releasePass(sessionId, station, passId, { lastWindowEndMs: 0 });
      await this.scheduleTick(sessionId, station, RETRY_MS);
    }
  }

  /** V7: audio cues found without AI (ad-break jingles) inserted as hint lines. */
  private async withCues(sessionId: string, station: string, from: number, to: number, lines: { startMs: number; text: string }[]) {
    const cues = await this.prisma.audioCue.findMany({
      where: { sessionId, station, positionMs: { gte: from, lt: to } },
      orderBy: { positionMs: 'asc' },
    });
    const hints = cues.map((c) => ({
      startMs: c.positionMs,
      text: c.kind === 'break_start' ? '⟦audio cue: ad-break start jingle⟧' : '⟦audio cue: ad-break end jingle⟧',
    }));
    return [...lines.map((l) => ({ startMs: l.startMs, text: l.text })), ...hints].sort((a, b) => a.startMs - b.startMs);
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
    const state = await this.prisma.detectorState.findUnique({
      where: { sessionId_station: { sessionId: cb.sessionId, station: cb.station } },
    });
    if (!state || state.inFlightPassId !== cb.passId) {
      // Session reset, or a pass that timed out and was replaced.
      this.logger.warn(`Ignoring callback of stale pass ${cb.passId}`);
      return;
    }
    void this.agentRuns.recordCompleted({
      agent: 'detector',
      sessionId: cb.sessionId,
      subject: { type: 'detection', id: cb.passId },
      label: cb.result
        ? cb.result.ads.length
          ? `${cb.result.ads.length} pub${cb.result.ads.length > 1 ? 's' : ''} repérée${cb.result.ads.length > 1 ? 's' : ''} sur ${cb.station.toUpperCase()}`
          : `Rien à signaler sur ${cb.station.toUpperCase()}`
        : `Passe échouée sur ${cb.station.toUpperCase()}`,
      data: { station: cb.station, ads: cb.result?.ads.length ?? 0 },
      usage: cb.result?.usage,
      traceId: cb.result?.traceId,
      failed: !cb.result,
    });
    if (cb.result) {
      await this.applyResult(cb, cb.result);
      await this.releasePass(cb.sessionId, cb.station, cb.passId);
      if (cb.final) await this.finishStation(cb.sessionId, cb.station);
      else await this.requestPass(cb.sessionId, cb.station);
    } else {
      this.logger.error(`Detection pass ${cb.passId} failed: ${cb.error ?? 'unknown error'}`);
      // Make the same window eligible again, after a short delay.
      await this.releasePass(cb.sessionId, cb.station, cb.passId, { lastWindowEndMs: 0 });
      await this.scheduleTick(cb.sessionId, cb.station, RETRY_MS);
    }
  }

  private async applyResult(cb: DetectionCallback, result: NonNullable<DetectionCallback['result']>) {
    const { sessionId, station } = cb;
    const base = await this.airedAtBase(sessionId, station);
    const touched = await this.prisma.$transaction(async (tx) => {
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
      const ads = [];
      for (const c of changes) {
        const data = {
          ...c.data,
          langfuseTraceId: result.traceId ?? null,
          airedAt: new Date(base.getTime() + c.data.startMs),
        };
        ads.push(
          c.kind === 'create'
            ? await tx.ad.create({ data: { ...data, sessionId, station } })
            : await tx.ad.update({ where: { id: c.id }, data }),
        );
      }
      // The settled point only moves forward and never past the transcript.
      const settledMs = Math.max(state?.settledMs ?? 0, Math.min(result.settledMs, cb.windowEndMs));
      await tx.detectorState.update({
        where: { sessionId_station: { sessionId, station } },
        data: { settledMs, lastPassAt: new Date() },
      });
      return ads;
    });
    for (const ad of touched) {
      this.events.emit(ad.status === 'open' ? 'ad.opened' : 'ad.closed', sessionId, ad);
    }
    // Analyst: once per ad switching to closed (the claim inside makes it idempotent).
    for (const ad of touched) {
      if (ad.status !== 'closed') continue;
      await this.analysis.requestAnalysis(ad.id);
      // V7: learn the station's ad-break jingles from the audio around the breaks.
      await this.fingerprints.add('jingle', { adId: ad.id }, { jobId: `jingle-${ad.id}`, removeOnComplete: true, removeOnFail: 100 });
    }
    await this.costs.recordDetection(
      sessionId,
      result.usage.model,
      result.usage.inputTokens,
      result.usage.outputTokens,
      result.usage.latencyMs,
    );
  }

  /** Wall-clock time of position 0 of a station (recordings: from the file names). */
  private async airedAtBase(sessionId: string, station: string) {
    const st = await this.prisma.sessionStation.findUnique({
      where: { sessionId_station: { sessionId, station } },
      include: { session: { select: { startedAt: true, createdAt: true } } },
    });
    return st?.airedAtBase ?? st?.session.startedAt ?? st?.session.createdAt ?? new Date();
  }

  /** End of a station's audio: an ad still open is cut by the end; the session ends with its last station. */
  async finishStation(sessionId: string, station: string) {
    const open = await this.prisma.ad.findMany({ where: { sessionId, station, status: 'open' } });
    for (const ad of open) {
      const closed = await this.prisma.ad.update({ where: { id: ad.id }, data: { status: 'closed' } });
      this.events.emit('ad.closed', sessionId, closed);
      await this.analysis.requestAnalysis(closed.id);
    }
    await this.prisma.detectorState.update({
      where: { sessionId_station: { sessionId, station } },
      data: { finished: true, inFlightPassId: null, inFlightSince: null },
    });
    await this.prisma.sessionStation.updateMany({ where: { sessionId, station }, data: { done: true } });
    const remaining = await this.prisma.sessionStation.count({ where: { sessionId, done: false } });
    if (remaining === 0) {
      const session = await this.prisma.demoSession.update({
        where: { id: sessionId },
        data: { status: 'done' },
        include: { stations: true },
      });
      this.events.emit('demo.state', sessionId, { session });
      this.logger.log(`Session ${sessionId} done`);
    }
  }
}
