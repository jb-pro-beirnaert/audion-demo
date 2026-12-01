import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { FINGERPRINT_QUEUE, type FingerprintJob } from '../queue/queues.js';
import { ConfigService } from '@nestjs/config';
import { AgentRunsService } from '../agent-runs/agent-runs.service.js';
import { WatchService } from '../watch/watch.service.js';
import { CostsService } from '../costs/costs.service.js';
import { EventsService } from '../events/events.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { wordsToLines } from '../processing/timeline.js';
import { brandKey, matchBrand } from './brand-match.js';

/** Analyst output (apps/agents/src/mastra/analysis/analyze.ts). Free text in French. */
export type Analysis = {
  brand: string;
  knownBrand: string | null;
  advertiser: string;
  sector: string;
  type: 'spot' | 'host_read';
  message: string;
  offer: string | null;
  target: string;
  callToAction: string | null;
  legalMentions: boolean;
};

export type AnalysisCallback = {
  adId: string;
  sessionId: string;
  result?: {
    analysis: Analysis;
    usage: { model: string; inputTokens: number; outputTokens: number; latencyMs?: number };
    traceId?: string;
  };
  error?: string;
};

const KNOWN_BRANDS_IN_PROMPT = 300;

/**
 * Analyst (specs/v3): triggered once per ad switching to closed, through the Mastra
 * `ad-analysis` workflow; the result comes back on POST /agents/analyses.
 */
@Injectable()
export class AnalysisService {
  private readonly logger = new Logger(AnalysisService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly events: EventsService,
    private readonly costs: CostsService,
    private readonly agentRuns: AgentRunsService,
    private readonly watch: WatchService,
    @InjectQueue(FINGERPRINT_QUEUE) private readonly fingerprints: Queue<FingerprintJob>,
  ) {}

  /** Starts the analysis of a closed ad; a no-op when it was already requested. */
  async requestAnalysis(adId: string, force = false) {
    const claimed = await this.prisma.ad.updateMany({
      where: { id: adId, status: 'closed', ...(force ? {} : { analysisStatus: null }) },
      data: { analysisStatus: 'pending', analysisError: null },
    });
    if (claimed.count === 0) return false;
    const ad = await this.prisma.ad.findUniqueOrThrow({ where: { id: adId } });
    const words = await this.prisma.transcriptWord.findMany({
      where: { sessionId: ad.sessionId, station: ad.station, startMs: { gte: ad.startMs, lt: ad.endMs } },
      orderBy: { startMs: 'asc' },
      select: { word: true, startMs: true, endMs: true },
    });
    const known = await this.prisma.brand.findMany({
      where: { fictional: false },
      orderBy: { createdAt: 'desc' },
      take: KNOWN_BRANDS_IN_PROMPT,
      select: { name: true, sector: true },
    });
    const input = {
      adId: ad.id,
      sessionId: ad.sessionId,
      station: ad.station,
      airedAt: ad.airedAt?.toISOString() ?? null,
      durationS: (ad.endMs - ad.startMs) / 1000,
      transcript: wordsToLines(words).map((l) => l.text).join('\n'),
      knownBrands: known,
    };
    try {
      await this.startWorkflow(`analysis-${ad.id}-${Date.now()}`, input);
    } catch (err) {
      this.logger.error(`Analysis of ad ${ad.id} not started: ${(err as Error).message}`);
      await this.prisma.ad.update({
        where: { id: ad.id },
        data: { analysisStatus: 'failed', analysisError: (err as Error).message.slice(0, 500) },
      });
    }
    return true;
  }

  private async startWorkflow(runId: string, inputData: unknown) {
    const base = `${this.config.getOrThrow<string>('AGENTS_URL')}/api/workflows/ad-analysis`;
    const post = async (path: string, body: unknown) => {
      const res = await fetch(`${base}/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`Mastra ${path} HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    };
    await post(`create-run?runId=${encodeURIComponent(runId)}`, {});
    await post(`start?runId=${encodeURIComponent(runId)}`, { inputData });
  }

  /** Callback: matches or creates the brand, enriches the ad, notifies the front end. */
  async handleCallback(cb: AnalysisCallback) {
    const ad = await this.prisma.ad.findUnique({ where: { id: cb.adId } });
    if (!ad) return; // session reset meanwhile
    if (!cb.result) {
      this.logger.error(`Analysis of ad ${cb.adId} failed: ${cb.error ?? 'unknown error'}`);
      await this.prisma.ad.update({
        where: { id: ad.id },
        data: { analysisStatus: 'failed', analysisError: (cb.error ?? 'unknown error').slice(0, 500) },
      });
      return;
    }
    const a = cb.result.analysis;
    const brands = await this.prisma.brand.findMany({ where: { fictional: false } });
    let brand = matchBrand(a, brands);
    let isNew = false;
    if (!brand) {
      const key = brandKey(a.brand);
      const existing = await this.prisma.brand.findUnique({ where: { key } });
      brand =
        existing ??
        (await this.prisma.brand.create({
          data: {
            name: a.brand.trim(),
            key,
            advertiser: a.advertiser.trim(),
            sector: a.sector,
            firstDetectedAt: ad.airedAt ?? new Date(),
            firstStation: ad.station,
          },
        }));
      isNew = !existing;
    }
    const updated = await this.prisma.ad.update({
      where: { id: ad.id },
      data: {
        analysisStatus: 'done',
        brandId: brand.id,
        sector: a.sector,
        type: a.type,
        message: a.message,
        offer: a.offer,
        target: a.target,
        callToAction: a.callToAction,
        legalMentions: a.legalMentions,
        analysisTraceId: cb.result.traceId ?? null,
        analyzedAt: new Date(),
      },
      include: { brand: true },
    });
    await this.costs.recordTokens(
      'analysis',
      ad.sessionId,
      cb.result.usage.model,
      cb.result.usage.inputTokens,
      cb.result.usage.outputTokens,
      cb.result.usage.latencyMs,
    );
    this.events.emit('ad.analyzed', ad.sessionId, updated);
    // V9: a watched competitor may be answered by the watch agent.
    void this.watch.consider(ad.id);
    void this.agentRuns.recordCompleted({
      agent: 'analyst',
      sessionId: ad.sessionId,
      subject: { type: 'ad', id: ad.id },
      label: `${brand.name} · ${a.sector}`,
      data: { station: ad.station, brand: brand.name, sector: a.sector, newBrand: isNew },
      usage: cb.result.usage,
      traceId: cb.result.traceId,
    });
    // V7: fingerprint the spot, so its next airings are recognised without AI.
    if (updated.type === 'spot') {
      await this.fingerprints.add('spot', { adId: ad.id }, { jobId: `spot-${ad.id}`, removeOnComplete: true, removeOnFail: 100 });
    }
    if (isNew) {
      this.events.emit('alert.new_brand', ad.sessionId, {
        brand: brand.name,
        advertiser: brand.advertiser,
        sector: brand.sector,
        station: ad.station,
        airedAt: ad.airedAt,
        adId: ad.id,
      });
    }
  }
}
