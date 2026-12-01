import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { brandKey } from '../analysis/brand-match.js';
import { shareOfVoice } from '../dashboard/dashboard.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { wordsToLines } from '../processing/timeline.js';

export type ReadFilters = { brand?: string; sector?: string; station?: string; from?: string; to?: string; limit?: string };

const PARIS = 'Europe/Paris';

/** "2026-11-30 15:12" in Paris time: what the chat agent reads and repeats. */
export const parisTime = (d: Date | null) =>
  d ? new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: PARIS }).format(d) : null;

/** ISO date or date-time; without an offset it is Paris time (radio air time). */
export function parseParis(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const v = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?(Z|[+-]\d{2}:?\d{2})?$/.test(v)) {
    throw new BadRequestException(`Invalid date "${value}" (expected ISO 8601, e.g. 2026-11-30 or 2026-11-30T07:00)`);
  }
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(v)) return new Date(v);
  const local = new Date(`${v.length === 10 ? `${v}T00:00:00` : v}Z`);
  const name = new Intl.DateTimeFormat('en-US', { timeZone: PARIS, timeZoneName: 'shortOffset' })
    .formatToParts(local)
    .find((p) => p.type === 'timeZoneName')?.value;
  const m = /GMT([+-]\d+)/.exec(name ?? '');
  return new Date(local.getTime() - (m ? Number(m[1]) : 0) * 3_600_000);
}

/**
 * Read API for the MCP server (specs/v5): compact answers over every session ("the market").
 * Replays of the same recordings are counted once (same brand, station and air time).
 */
@Injectable()
export class ReadService {
  constructor(private readonly prisma: PrismaService) {}

  private async where(f: ReadFilters): Promise<Prisma.AdWhereInput> {
    const from = parseParis(f.from);
    const to = parseParis(f.to);
    let brandIds: string[] | undefined;
    if (f.brand) {
      const key = brandKey(f.brand);
      const brands = await this.prisma.brand.findMany({ where: { fictional: false, key: { contains: key } }, select: { id: true } });
      brandIds = brands.map((b) => b.id);
    }
    return {
      status: 'closed',
      analysisStatus: 'done',
      ...(f.sector ? { OR: [{ sector: f.sector }, { sector: null, brand: { sector: f.sector } }] } : {}),
      ...(f.station ? { station: f.station.toLowerCase() } : {}),
      ...(brandIds ? { brandId: { in: brandIds } } : {}),
      ...(from || to ? { airedAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
    };
  }

  private async airings(f: ReadFilters) {
    const ads = await this.prisma.ad.findMany({
      where: await this.where(f),
      include: { brand: true },
      orderBy: { airedAt: 'desc' },
      take: 5000,
    });
    const seen = new Set<string>();
    return ads.filter((a) => {
      const key = `${a.station}|${a.brandId}|${a.airedAt?.toISOString().slice(0, 19)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  async ads(f: ReadFilters) {
    const limit = Math.min(50, Math.max(1, Number(f.limit) || 20));
    const all = await this.airings(f);
    return {
      total: all.length,
      ads: all.slice(0, limit).map((a) => ({
        id: a.id,
        brand: a.brand?.name,
        advertiser: a.brand?.advertiser,
        sector: a.sector ?? a.brand?.sector,
        station: a.station,
        airedAt: parisTime(a.airedAt),
        durationS: Math.round((a.endMs - a.startMs) / 1000),
        type: a.type,
        offer: a.offer,
      })),
    };
  }

  async shareOfVoice(f: ReadFilters) {
    const all = await this.airings(f);
    const sov = shareOfVoice(
      all.map((a) => ({ brandId: a.brandId, brand: a.brand?.name ?? null, sector: a.sector ?? a.brand?.sector ?? null, durationMs: a.endMs - a.startMs })),
    );
    return {
      airings: all.length,
      period: { from: parisTime(all.at(-1)?.airedAt ?? null), to: parisTime(all[0]?.airedAt ?? null) },
      sectors: sov.map((s) => ({
        sector: s.sector,
        airings: s.airings,
        adTimeS: Math.round(s.durationMs / 1000),
        brands: s.brands.map((b) => ({ brand: b.brand, airings: b.airings, adTimeS: Math.round(b.durationMs / 1000), share: Math.round(b.share * 1000) / 10 })),
      })),
    };
  }

  async advertiserHistory(f: ReadFilters) {
    if (!f.brand) throw new BadRequestException('brand is required');
    const all = await this.airings(f);
    const byStation: Record<string, number> = {};
    for (const a of all) byStation[a.station] = (byStation[a.station] ?? 0) + 1;
    const brands = [...new Map(all.flatMap((a) => (a.brand ? [[a.brand.id, a.brand]] : []))).values()];
    return {
      brands: brands.map((b) => ({ name: b.name, advertiser: b.advertiser, sector: b.sector, firstDetected: parisTime(b.firstDetectedAt) })),
      airings: all.length,
      byStation,
      history: all.slice(0, 40).map((a) => ({
        id: a.id,
        station: a.station,
        airedAt: parisTime(a.airedAt),
        durationS: Math.round((a.endMs - a.startMs) / 1000),
        message: a.message,
        offer: a.offer,
        callToAction: a.callToAction,
      })),
    };
  }

  async transcript(id: string) {
    const ad = await this.prisma.ad.findUnique({ where: { id }, include: { brand: true } });
    if (!ad) throw new NotFoundException('Unknown ad');
    const words = await this.prisma.transcriptWord.findMany({
      where: { sessionId: ad.sessionId, station: ad.station, startMs: { gte: ad.startMs, lt: ad.endMs } },
      orderBy: { startMs: 'asc' },
      select: { word: true, startMs: true, endMs: true },
    });
    return {
      id: ad.id,
      brand: ad.brand?.name ?? null,
      station: ad.station,
      airedAt: parisTime(ad.airedAt),
      transcript: wordsToLines(words).map((l) => l.text).join('\n'),
    };
  }

}
