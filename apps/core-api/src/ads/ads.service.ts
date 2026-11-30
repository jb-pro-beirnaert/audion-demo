import { Injectable, NotFoundException } from '@nestjs/common';
import { AnalysisService } from '../analysis/analysis.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Buckets, StorageService } from '../storage/storage.service.js';

@Injectable()
export class AdsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly analysis: AnalysisService,
  ) {}

  async get(id: string) {
    const ad = await this.prisma.ad.findUnique({ where: { id }, include: { brand: true } });
    if (!ad) throw new NotFoundException('Unknown ad');
    return ad;
  }

  /** Chunks covering the ad, with signed URLs: the front end plays from startMs to endMs. */
  async replay(id: string) {
    const ad = await this.get(id);
    const chunks = await this.prisma.audioChunk.findMany({
      where: {
        sessionId: ad.sessionId,
        station: ad.station,
        startMs: { lt: ad.endMs },
        endMs: { gt: ad.startMs },
        key: { not: null },
      },
      orderBy: { index: 'asc' },
    });
    return {
      station: ad.station,
      startMs: ad.startMs,
      endMs: ad.endMs,
      chunks: await Promise.all(
        chunks.map(async (c) => ({
          index: c.index,
          startMs: c.startMs,
          endMs: c.endMs,
          last: c.last,
          url: await this.storage.signedUrl(Buckets.chunks, c.key!),
        })),
      ),
    };
  }

  /** Runs the analyst again (after a failure, or to refresh). */
  async reanalyse(id: string) {
    await this.get(id);
    return { started: await this.analysis.requestAnalysis(id, true) };
  }
}
