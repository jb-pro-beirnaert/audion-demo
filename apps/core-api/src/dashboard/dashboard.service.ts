import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type DashboardFilters = {
  sessionId?: string;
  station?: string;
  sector?: string;
  /** ISO dates on the air time. */
  from?: string;
  to?: string;
};

type Airing = {
  id: string;
  station: string;
  airedAt: Date;
  durationMs: number;
  brandId: string | null;
  brand: string | null;
  sector: string | null;
  type: string | null;
};

/** Market aggregates (specs/v3): plain SQL, no AI. Only closed ads count as airings. */
@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  private where(f: DashboardFilters) {
    const parts: Prisma.Sql[] = [Prisma.sql`a.status = 'closed'`, Prisma.sql`a."airedAt" IS NOT NULL`];
    if (f.sessionId) parts.push(Prisma.sql`a."sessionId" = ${f.sessionId}::uuid`);
    if (f.station) parts.push(Prisma.sql`a.station = ${f.station}`);
    if (f.sector) parts.push(Prisma.sql`COALESCE(a.sector, b.sector) = ${f.sector}`);
    if (f.from) parts.push(Prisma.sql`a."airedAt" >= ${new Date(f.from)}`);
    if (f.to) parts.push(Prisma.sql`a."airedAt" < ${new Date(f.to)}`);
    return Prisma.join(parts, ' AND ');
  }

  async dashboard(f: DashboardFilters) {
    const airings = await this.prisma.$queryRaw<Airing[]>`
      SELECT a.id, a.station, a."airedAt", (a."endMs" - a."startMs")::int AS "durationMs",
             a."brandId", b.name AS brand, COALESCE(a.sector, b.sector) AS sector, a.type::text AS type
      FROM ads a LEFT JOIN brands b ON b.id = a."brandId"
      WHERE ${this.where(f)}
      ORDER BY a."airedAt"
      LIMIT 5000`;

    // Filter options come from the scope without the station/sector filters themselves.
    const options = await this.prisma.$queryRaw<{ station: string; sector: string | null }[]>`
      SELECT DISTINCT a.station, COALESCE(a.sector, b.sector) AS sector FROM ads a LEFT JOIN brands b ON b.id = a."brandId"
      WHERE ${this.where({ sessionId: f.sessionId, from: f.from, to: f.to })}`;

    const periodFrom = f.from ? new Date(f.from) : airings[0]?.airedAt;
    const periodTo = f.to ? new Date(f.to) : airings.at(-1)?.airedAt;

    return {
      filters: f,
      period: { from: periodFrom ?? null, to: periodTo ?? null },
      options: {
        stations: [...new Set(options.map((o) => o.station))].sort(),
        sectors: [...new Set(options.flatMap((o) => (o.sector ? [o.sector] : [])))].sort(),
      },
      totals: {
        airings: airings.length,
        analysed: airings.filter((a) => a.brandId).length,
        durationMs: airings.reduce((s, a) => s + a.durationMs, 0),
      },
      shareOfVoice: shareOfVoice(airings),
      timeline: airings.map((a) => ({
        id: a.id,
        station: a.station,
        airedAt: a.airedAt,
        durationMs: a.durationMs,
        brand: a.brand,
        sector: a.sector,
      })),
      alerts: await this.alerts(airings, periodFrom, periodTo),
    };
  }

  private async alerts(airings: Airing[], from?: Date, to?: Date) {
    if (!from || !to) return [];
    const alerts: {
      kind: 'new_advertiser' | 'doubling';
      brand: string;
      sector: string | null;
      station?: string;
      at?: Date;
      before?: number;
      after?: number;
    }[] = [];

    // New advertiser: first ever detection inside the period.
    const brandIds = [...new Set(airings.flatMap((a) => (a.brandId ? [a.brandId] : [])))];
    const fresh = await this.prisma.brand.findMany({
      where: { id: { in: brandIds }, firstDetectedAt: { gte: from, lte: to } },
      orderBy: { firstDetectedAt: 'desc' },
    });
    for (const b of fresh) {
      alerts.push({ kind: 'new_advertiser', brand: b.name, sector: b.sector, station: b.firstStation ?? undefined, at: b.firstDetectedAt });
    }

    // Doubling: airings in the second half of the period at least twice those of the first.
    const mid = from.getTime() + (to.getTime() - from.getTime()) / 2;
    const halves = new Map<string, { brand: string; sector: string | null; before: number; after: number }>();
    for (const a of airings) {
      if (!a.brandId || !a.brand) continue;
      const h = halves.get(a.brandId) ?? { brand: a.brand, sector: a.sector, before: 0, after: 0 };
      if (a.airedAt.getTime() < mid) h.before++;
      else h.after++;
      halves.set(a.brandId, h);
    }
    for (const h of halves.values()) {
      if (h.before >= 1 && h.after >= 2 && h.after >= 2 * h.before) {
        alerts.push({ kind: 'doubling', brand: h.brand, sector: h.sector, before: h.before, after: h.after });
      }
    }
    return alerts;
  }
}

/** Airings and cumulative duration per brand, and each brand's share within its sector. */
export function shareOfVoice(airings: Pick<Airing, 'brandId' | 'brand' | 'sector' | 'durationMs'>[]) {
  const sectors = new Map<string, Map<string, { brand: string; airings: number; durationMs: number }>>();
  for (const a of airings) {
    if (!a.brandId || !a.brand) continue;
    const sector = a.sector ?? 'other';
    const brands = sectors.get(sector) ?? new Map();
    const b = brands.get(a.brandId) ?? { brand: a.brand, airings: 0, durationMs: 0 };
    b.airings++;
    b.durationMs += a.durationMs;
    brands.set(a.brandId, b);
    sectors.set(sector, brands);
  }
  return [...sectors.entries()]
    .map(([sector, brands]) => {
      const list = [...brands.values()];
      const durationMs = list.reduce((s, b) => s + b.durationMs, 0);
      return {
        sector,
        airings: list.reduce((s, b) => s + b.airings, 0),
        durationMs,
        brands: list
          .map((b) => ({ ...b, share: durationMs ? b.durationMs / durationMs : 0 }))
          .sort((x, y) => y.durationMs - x.durationMs),
      };
    })
    .sort((x, y) => y.durationMs - x.durationMs);
}
