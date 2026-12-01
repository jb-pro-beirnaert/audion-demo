import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';

export type QuotaKind = 'session' | 'counter_ad' | 'chat';

const VARS: Record<QuotaKind, string> = {
  session: 'DAILY_RUN_QUOTA',
  counter_ad: 'DAILY_COUNTER_AD_QUOTA',
  chat: 'DAILY_CHAT_QUOTA',
};

/**
 * Daily quota (V7, online deployment): caps the runs a public demo can trigger per day
 * (Paris day). A limit of 0 or unset means no quota (local demo).
 */
@Injectable()
export class QuotaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private limit(kind: QuotaKind) {
    return Number(this.config.get<string>(VARS[kind]) ?? 0) || 0;
  }

  /** Counts one run; throws 429 once the day's limit is reached. */
  async consume(kind: QuotaKind) {
    const limit = this.limit(kind);
    if (limit <= 0) return;
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date());
    const row = await this.prisma.usageQuota.upsert({
      where: { day_kind: { day, kind } },
      create: { day, kind, count: 1 },
      update: { count: { increment: 1 } },
    });
    if (row.count > limit) {
      throw new HttpException(`Daily quota reached (${limit} ${kind.replace('_', '-')} runs per day): try again tomorrow`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  async status() {
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date());
    const rows = await this.prisma.usageQuota.findMany({ where: { day } });
    return Object.fromEntries(
      (Object.keys(VARS) as QuotaKind[]).map((k) => [k, { used: rows.find((r) => r.kind === k)?.count ?? 0, limit: this.limit(k) }]),
    );
  }
}
