import { Injectable, NotFoundException } from '@nestjs/common';
import { CostsService } from '../costs/costs.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Read side for the front end (polling in V1). */
@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly costs: CostsService,
  ) {}

  list() {
    return this.prisma.demoSession.findMany({
      orderBy: { createdAt: 'desc' },
      take: 20,
      omit: { audioPath: true },
    });
  }

  async get(id: string) {
    const session = await this.prisma.demoSession.findUnique({
      where: { id },
      omit: { audioPath: true },
    });
    if (!session) throw new NotFoundException('Unknown session');
    const state = await this.prisma.detectorState.findUnique({
      where: { sessionId_station: { sessionId: id, station: session.station } },
    });
    return {
      ...session,
      settledMs: state?.settledMs ?? 0,
      estimatedCostUsd: await this.costs.totalForSession(id),
    };
  }

  async audioPath(id: string) {
    const s = await this.prisma.demoSession.findUnique({ where: { id }, select: { audioPath: true } });
    if (!s) throw new NotFoundException('Unknown session');
    return s.audioPath;
  }

  /** Words as compact tuples [word, startMs, endMs]. */
  async transcript(id: string) {
    const words = await this.prisma.transcriptWord.findMany({
      where: { sessionId: id },
      orderBy: { startMs: 'asc' },
      select: { word: true, startMs: true, endMs: true },
    });
    return words.map((w) => [w.word, w.startMs, w.endMs] as const);
  }

  ads(id: string) {
    return this.prisma.ad.findMany({
      where: { sessionId: id },
      orderBy: { startMs: 'asc' },
    });
  }
}
