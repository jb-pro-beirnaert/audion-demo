import { Injectable, NotFoundException } from '@nestjs/common';
import { CostsService } from '../costs/costs.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Buckets, StorageService } from '../storage/storage.service.js';

/** Read side for the front end (initial load; live updates come over SSE). */
@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly costs: CostsService,
    private readonly storage: StorageService,
  ) {}

  list() {
    return this.prisma.demoSession.findMany({
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: { stations: { select: { station: true } } },
    });
  }

  async get(id: string) {
    const session = await this.prisma.demoSession.findUnique({
      where: { id },
      include: { stations: true, detectorState: true, persona: true },
    });
    if (!session) throw new NotFoundException('Unknown session');
    const progress = await this.prisma.audioChunk.groupBy({
      by: ['station', 'status'],
      where: { sessionId: id },
      _count: { _all: true },
    });
    return {
      ...session,
      progress: progress.map((p) => ({ station: p.station, status: p.status, count: p._count._all })),
      estimatedCostUsd: await this.costs.totalForSession(id),
    };
  }

  /** Words as compact tuples [word, startMs, endMs], for one station or all. */
  async transcript(id: string, station?: string) {
    const words = await this.prisma.transcriptWord.findMany({
      where: { sessionId: id, ...(station ? { station } : {}) },
      orderBy: { startMs: 'asc' },
      select: { word: true, startMs: true, endMs: true, station: true },
    });
    if (station) return words.map((w) => [w.word, w.startMs, w.endMs] as const);
    const byStation: Record<string, [string, number, number][]> = {};
    for (const w of words) (byStation[w.station] ??= []).push([w.word, w.startMs, w.endMs]);
    return byStation;
  }

  ads(id: string) {
    return this.prisma.ad.findMany({
      where: { sessionId: id },
      orderBy: [{ startMs: 'asc' }],
      include: { brand: true },
    });
  }

  /** Chunks of a station, with a signed Garage URL for playback. */
  async chunks(id: string, station: string) {
    const chunks = await this.prisma.audioChunk.findMany({
      where: { sessionId: id, station },
      orderBy: { index: 'asc' },
    });
    return Promise.all(
      chunks.map(async (c) => ({
        station: c.station,
        index: c.index,
        startMs: c.startMs,
        endMs: c.endMs,
        type: c.type,
        status: c.status,
        last: c.last,
        metadataTitle: c.metadataTitle,
        url: c.key ? await this.storage.signedUrl(Buckets.chunks, c.key) : null,
      })),
    );
  }

  async chunkUrl(id: string, station: string, index: number) {
    const c = await this.prisma.audioChunk.findUnique({
      where: { sessionId_station_index: { sessionId: id, station, index } },
    });
    if (!c?.key) throw new NotFoundException('Unknown chunk');
    return { url: await this.storage.signedUrl(Buckets.chunks, c.key) };
  }
}
