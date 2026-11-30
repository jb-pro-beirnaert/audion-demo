import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { OVERLAP_MS } from '../processing/timeline.js';

/**
 * "Behind the scenes" (specs/v6): measured quality, costs and latency — the proof that the
 * AI work is measured, not self-declared.
 */
@Injectable()
export class BehindTheScenesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Latest result of each eval (evals/results/*-latest.json, written by the eval scripts). */
  private async evals() {
    const dir = this.config.get<string>('EVALS_RESULTS_DIR') ?? '/evals-results';
    const files = await readdir(dir).catch(() => [] as string[]);
    const out: Record<string, unknown> = {};
    for (const f of files.filter((x) => x.endsWith('-latest.json'))) {
      try {
        out[f.replace('-latest.json', '')] = JSON.parse(await readFile(join(dir, f), 'utf8'));
      } catch {
        // half-written file: skip
      }
    }
    return out;
  }

  async get(sessionId?: string) {
    const where = sessionId ? Prisma.sql`"sessionId" = ${sessionId}::uuid` : Prisma.sql`TRUE`;

    // Audio processed = what the chunks cover, overlaps counted once.
    const [audio] = await this.prisma.$queryRaw<{ ms: number | null; chunks: number; speech: number }[]>`
      SELECT SUM(("endMs" - "startMs") - CASE WHEN "index" > 0 THEN ${OVERLAP_MS} ELSE 0 END)::float AS ms,
             COUNT(*)::int AS chunks,
             COUNT(*) FILTER (WHERE type = 'speech')::int AS speech
      FROM chunks WHERE ${where}`;
    const audioHours = (audio?.ms ?? 0) / 3_600_000;

    const costs = await this.prisma.$queryRaw<
      { service: string; provider: string; model: string; usd: number; calls: number; avgLatencyMs: number | null; units: number; unit: string }[]
    >`
      SELECT service, provider, model, SUM("estimatedCostUsd")::float AS usd,
             COUNT(*) FILTER (WHERE unit IN ('input_tokens', 'audio_seconds', 'characters'))::int AS calls,
             AVG("latencyMs")::float AS "avgLatencyMs",
             SUM(units) FILTER (WHERE unit IN ('input_tokens', 'audio_seconds', 'characters'))::float AS units,
             MIN(unit) FILTER (WHERE unit IN ('input_tokens', 'audio_seconds', 'characters')) AS unit
      FROM cost_events WHERE ${where}
      GROUP BY service, provider, model
      ORDER BY usd DESC`;
    const totalUsd = costs.reduce((s, c) => s + c.usd, 0);

    const cache = await this.prisma.$queryRaw<{ transcribed: number; fromCache: number }[]>`
      SELECT COUNT(*) FILTER (WHERE status = 'transcribed')::int AS transcribed,
             COUNT(*) FILTER (WHERE "fromCache")::int AS "fromCache"
      FROM chunks WHERE ${where}`;

    const ads = await this.prisma.ad.findMany({
      where: { ...(sessionId ? { sessionId } : {}), OR: [{ langfuseTraceId: { not: null } }, { analysisTraceId: { not: null } }] },
      orderBy: { updatedAt: 'desc' },
      take: 10,
      select: { id: true, station: true, airedAt: true, langfuseTraceId: true, analysisTraceId: true, brand: { select: { name: true } } },
    });
    const counterAds = await this.prisma.counterAd.findMany({
      where: { langfuseTraceId: { not: null }, ...(sessionId ? { ad: { sessionId } } : {}) },
      orderBy: { updatedAt: 'desc' },
      take: 5,
      select: { id: true, langfuseTraceId: true, status: true, brand: { select: { name: true } } },
    });

    // V7: what fingerprints saved — airings recognised without transcription, detection or analysis.
    const [fp] = await this.prisma.$queryRaw<{ recognised: number; skipped: number }[]>`
      SELECT (SELECT COUNT(*)::int FROM ads WHERE source = 'fingerprint' AND ${where}) AS recognised,
             (SELECT COUNT(*)::int FROM chunks WHERE "transcriptionSkipped" AND ${where}) AS skipped`;
    const perCall = (service: string) => {
      const rows = costs.filter((c) => c.service === service);
      const calls = rows.reduce((s, c) => s + c.calls, 0);
      return calls ? rows.reduce((s, c) => s + c.usd, 0) / calls : 0;
    };
    const fingerprints = {
      spots: await this.prisma.adFingerprint.count(),
      jinglesConfirmed: await this.prisma.stationJingle.count({ where: { confirmed: true } }),
      airingsRecognised: fp?.recognised ?? 0,
      analysisCallsAvoided: fp?.recognised ?? 0,
      transcriptionsSkipped: fp?.skipped ?? 0,
      estimatedSavedUsd: (fp?.recognised ?? 0) * perCall('analysis') + (fp?.skipped ?? 0) * perCall('transcription'),
    };

    return {
      scope: sessionId ?? 'all',
      fingerprints,
      evals: await this.evals(),
      audio: { hours: audioHours, chunks: audio?.chunks ?? 0, speechChunks: audio?.speech ?? 0 },
      costs: {
        totalUsd,
        perAudioHourUsd: audioHours > 0 ? totalUsd / audioHours : null,
        byService: costs.map((c) => ({
          ...c,
          perAudioHourUsd: audioHours > 0 ? c.usd / audioHours : null,
        })),
      },
      transcriptionCache: cache[0] ?? { transcribed: 0, fromCache: 0 },
      traces: {
        ads: ads.map((a) => ({ id: a.id, brand: a.brand?.name ?? null, station: a.station, airedAt: a.airedAt, detector: a.langfuseTraceId, analyst: a.analysisTraceId })),
        counterAds: counterAds.map((c) => ({ id: c.id, brand: c.brand.name, status: c.status, trace: c.langfuseTraceId })),
      },
    };
  }
}
