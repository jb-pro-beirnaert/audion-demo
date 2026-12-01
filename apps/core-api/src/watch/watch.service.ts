import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CounterAdsService, GOALS } from '../counter-ads/counter-ads.service.js';
import { EventsService } from '../events/events.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { brandKey } from '../analysis/brand-match.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { parisTime } from '../read/read.service.js';
import { isWatched, parisDay, ruleDecision, watchlistOf, type PastRiposte } from './rules.js';

export type WatchResult = {
  decision?: 'riposte' | 'skip' | 'wait';
  justification?: string;
  goal?: string;
  format?: number;
  runId?: string;
  error?: string;
};

/**
 * Watch agent (specs/v9): when an analysed ad belongs to the persona's watchlist and the
 * autopilot is on, code rules decide first (budget, same competitor, one at a time); else the
 * Mastra `watch` workflow decides (riposte, skip, wait) and calls back. A riposte starts the
 * riposte agent (V8), which still waits for human approval. Every decision is audited.
 */
@Injectable()
export class WatchService {
  private readonly logger = new Logger(WatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly events: EventsService,
    private readonly counterAds: CounterAdsService,
  ) {}

  /** Ripostes the persona may launch per air day (the advertiser's budget). */
  dailyBudget() {
    return Number(this.config.get<string>('WATCH_DAILY_RIPOSTES') ?? 5) || 5;
  }

  /** Fictional brands with a watchlist; the default persona first. */
  async personas() {
    const brands = await this.prisma.brand.findMany({ where: { fictional: true }, orderBy: { name: 'asc' } });
    return brands
      .map((b) => ({ ...b, watch: watchlistOf(b.profile) }))
      .filter((b) => b.watch)
      .sort((a, b) => Number(b.watch!.default) - Number(a.watch!.default));
  }

  async defaultPersonaId() {
    return (await this.personas())[0]?.id ?? null;
  }

  async updateSession(id: string, body: { autopilot?: boolean; personaBrandId?: string }) {
    const session = await this.prisma.demoSession.findUnique({ where: { id } });
    if (!session) throw new NotFoundException('Unknown session');
    if (body.personaBrandId) {
      const persona = (await this.personas()).find((p) => p.id === body.personaBrandId);
      if (!persona) throw new BadRequestException('personaBrandId must be a fictional brand with a watchlist');
    }
    const updated = await this.prisma.demoSession.update({
      where: { id },
      data: {
        ...(typeof body.autopilot === 'boolean' ? { autopilot: body.autopilot } : {}),
        ...(body.personaBrandId ? { personaBrandId: body.personaBrandId } : {}),
      },
      include: { persona: true },
    });
    await this.audit('user', `session.${typeof body.autopilot === 'boolean' ? (body.autopilot ? 'autopilot_on' : 'autopilot_off') : 'persona'}`, `session:${id}`, {
      persona: updated.persona?.name,
    });
    this.events.emit('demo.state', id, { session: { id, autopilot: updated.autopilot, personaBrandId: updated.personaBrandId } });
    return { autopilot: updated.autopilot, personaBrandId: updated.personaBrandId, persona: updated.persona };
  }

  private audit(actor: string, action: string, target: string, details?: Prisma.InputJsonValue) {
    return this.prisma.auditLog.create({ data: { actor, action, target, details } });
  }

  /** Watch ripostes of a session: competitor and air time of the ad they answer. */
  private async pastRipostes(sessionId: string): Promise<(PastRiposte & { counterAdId: string | null; adId: string })[]> {
    // A riposte that could not start does not use the budget.
    const decisions = await this.prisma.watchDecision.findMany({ where: { sessionId, decision: 'riposte', status: { not: 'failed' } } });
    const ads = await this.prisma.ad.findMany({ where: { id: { in: decisions.map((d) => d.adId) } }, select: { id: true, airedAt: true } });
    return decisions.map((d) => ({ competitor: d.competitor, airedAt: ads.find((a) => a.id === d.adId)?.airedAt ?? null, counterAdId: d.counterAdId, adId: d.adId }));
  }

  /** Called for every analysed ad (analyst or fingerprint). Never throws. */
  async consider(adId: string) {
    try {
      await this.considerOrThrow(adId);
    } catch (err) {
      this.logger.warn(`Watch of ad ${adId} failed: ${(err as Error).message}`);
    }
  }

  private async considerOrThrow(adId: string) {
    const ad = await this.prisma.ad.findUnique({ where: { id: adId }, include: { brand: true, session: { include: { persona: true } } } });
    const persona = ad?.session.persona;
    if (!ad?.brand || ad.brand.fictional || !ad.session.autopilot || !persona) return;
    const watch = watchlistOf(persona.profile);
    if (!watch || !isWatched(watch, { brand: ad.brand.name, sector: ad.sector ?? ad.brand.sector })) return;
    if (await this.prisma.watchDecision.findFirst({ where: { adId } })) return;
    // Queued first: one decision at a time per session, in air order (see next()).
    const d = await this.prisma.watchDecision.create({
      data: { sessionId: ad.sessionId, adId, personaBrandId: persona.id, competitor: ad.brand.name, status: 'queued' },
    });
    this.emit(d.id);
    await this.next(ad.sessionId);
  }

  /**
   * Starts the next queued decision of a session when none is being thought: code rules first
   * (budget, same competitor within 30 min), else the watch agent.
   */
  private async next(sessionId: string): Promise<void> {
    // A decision lost in a restart must not block the next ones.
    await this.prisma.watchDecision.updateMany({
      where: { sessionId, status: 'thinking', updatedAt: { lt: new Date(Date.now() - 120_000) } },
      data: { status: 'failed', justification: 'Pas de réponse de l’agent de veille en 2 min.' },
    });
    // Claim atomically: only one caller turns the oldest queued decision into "thinking".
    const claimed = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE "watch_decisions" SET "status" = 'thinking', "updatedAt" = now()
      WHERE "id" = (
        SELECT "id" FROM "watch_decisions" WHERE "sessionId" = ${sessionId}::uuid AND "status" = 'queued'
        ORDER BY "createdAt" ASC LIMIT 1
      )
      AND NOT EXISTS (SELECT 1 FROM "watch_decisions" WHERE "sessionId" = ${sessionId}::uuid AND "status" = 'thinking')
      RETURNING "id"`;
    const id = claimed[0]?.id;
    if (!id) return;
    const d = await this.prisma.watchDecision.findUniqueOrThrow({ where: { id } });
    const ad = await this.prisma.ad.findUnique({ where: { id: d.adId }, include: { brand: true, session: { include: { persona: true } } } });
    const persona = ad?.session.persona;
    if (!ad?.brand || !persona || persona.id !== d.personaBrandId || !ad.session.autopilot) {
      await this.prisma.watchDecision.update({ where: { id }, data: { status: 'failed', justification: 'Pilote automatique coupé ou persona changée.' } });
      this.emit(id);
      return this.next(sessionId);
    }

    const airedAt = ad.airedAt ?? new Date();
    const ripostes = await this.pastRipostes(sessionId);
    const rule = ruleDecision({ competitor: ad.brand.name, airedAt, ripostes, dailyBudget: this.dailyBudget() });
    if (rule) {
      await this.prisma.watchDecision.update({ where: { id }, data: { status: 'decided', source: 'rule', ...rule } });
      await this.audit('watch-rules', `watch.${rule.decision}`, `ad:${ad.id}`, { competitor: ad.brand.name, justification: rule.justification });
      this.emit(id);
      return this.next(sessionId);
    }

    this.emit(id);
    const watch = watchlistOf(persona.profile)!;
    const day = parisDay(airedAt);
    const profile = (persona.profile ?? {}) as { positioning?: string; products?: string[]; tone?: string };
    const input = {
      decisionId: id,
      sessionId,
      adId: ad.id,
      day,
      persona: {
        name: persona.name,
        sector: persona.sector,
        positioning: profile.positioning ?? '',
        products: profile.products ?? [],
        tone: profile.tone ?? '',
        watch: { sectors: watch.sectors, brands: watch.brands },
      },
      ad: {
        brand: ad.brand.name,
        sector: ad.sector ?? ad.brand.sector,
        station: ad.station,
        airedAt: parisTime(airedAt),
        durationS: Math.round((ad.endMs - ad.startMs) / 1000),
        message: ad.message,
        offer: ad.offer,
        target: ad.target,
      },
      budget: { used: ripostes.filter((r) => r.airedAt && parisDay(r.airedAt) === day).length, limit: this.dailyBudget() },
    };
    try {
      await this.mastra('create-run', id, {});
      await this.mastra('start', id, { inputData: input });
    } catch (err) {
      await this.handleResult(id, { error: `Watch agent not started: ${(err as Error).message}` });
    }
  }

  private async mastra(path: string, runId: string, body: unknown) {
    const url = `${this.config.getOrThrow<string>('AGENTS_URL')}/api/workflows/watch/${path}?runId=${encodeURIComponent(runId)}`;
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Mastra ${path} HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }

  /** Callback of the watch workflow. A riposte is re-checked by the rules, then started. */
  async handleResult(id: string, r: WatchResult) {
    const d = await this.prisma.watchDecision.findUnique({ where: { id } });
    if (!d || d.status !== 'thinking') return;
    if (r.error || !r.decision) {
      await this.prisma.watchDecision.update({ where: { id }, data: { status: 'failed', justification: (r.error ?? 'no decision').slice(0, 500), agentRunId: r.runId } });
      this.emit(id);
      return this.next(d.sessionId);
    }
    const goal = GOALS.includes(r.goal as (typeof GOALS)[number]) ? r.goal! : 'counter_offer';
    const format = r.format === 20 ? 20 : 30;
    await this.prisma.watchDecision.update({
      where: { id },
      data: {
        status: 'decided',
        decision: r.decision,
        justification: r.justification?.slice(0, 1000) ?? null,
        ...(r.decision === 'riposte' ? { goal, format } : {}),
        agentRunId: r.runId ?? null,
      },
    });
    await this.audit('watch-agent', `watch.${r.decision}`, `ad:${d.adId}`, { competitor: d.competitor, justification: r.justification, goal, format });

    this.emit(id);
    if (r.decision === 'riposte') void this.startRiposte(id, d.adId, d.personaBrandId, goal, format, r.justification ?? '');
    await this.next(d.sessionId);
  }

  /**
   * Starts the riposte agent for a watch decision. An ad can be briefly re-opened by a later
   * detection pass (e.g. an airing recognised by its fingerprint, then seen by the detector):
   * the start is retried while the ad is not closed, for about a minute.
   */
  private async startRiposte(id: string, adId: string, brandId: string, goal: string, format: number, justification: string) {
    for (let attempt = 1; ; attempt++) {
      try {
        const ca = await this.counterAds.create(adId, { brandId, goal, format, trigger: 'watch' });
        await this.prisma.watchDecision.update({ where: { id }, data: { counterAdId: ca.id } });
        break;
      } catch (err) {
        if (err instanceof ConflictException && attempt < 6) {
          await new Promise((resolve) => setTimeout(resolve, 10_000));
          continue;
        }
        this.logger.warn(`Riposte of watch decision ${id} not started: ${(err as Error).message}`);
        await this.prisma.watchDecision.update({
          where: { id },
          data: { status: 'failed', justification: `${justification} — riposte non lancée : ${(err as Error).message}`.slice(0, 1000) },
        });
        break;
      }
    }
    await this.emit(id);
  }

  private async emit(id: string) {
    const v = await this.view(id);
    if (v) this.events.emit('watch.decision', v.sessionId, v);
  }

  private async view(id: string) {
    const d = await this.prisma.watchDecision.findUnique({ where: { id } });
    if (!d) return null;
    const ad = await this.prisma.ad.findUnique({ where: { id: d.adId }, select: { station: true, airedAt: true, offer: true, message: true, sector: true } });
    return { ...d, ad };
  }

  /** "Ripostes" page: watch decisions and every counter-ad of the session, newest first. */
  async ripostes(sessionId: string) {
    const decisions = await this.prisma.watchDecision.findMany({ where: { sessionId }, orderBy: { createdAt: 'desc' } });
    const counterAds = await this.prisma.counterAd.findMany({
      where: { ad: { sessionId } },
      orderBy: { createdAt: 'desc' },
      include: { brand: true, ad: { include: { brand: true } } },
    });
    const ads = await this.prisma.ad.findMany({
      where: { id: { in: decisions.map((d) => d.adId) } },
      select: { id: true, station: true, airedAt: true, offer: true, message: true, sector: true },
    });
    const costs = await this.prisma.agentRun.groupBy({
      by: ['subjectId'],
      where: { subjectType: 'counter_ad', subjectId: { in: counterAds.map((c) => c.id) } },
      _sum: { costUsd: true },
    });
    return {
      persona: (await this.prisma.demoSession.findUnique({ where: { id: sessionId }, include: { persona: true } }))?.persona ?? null,
      budget: { used: decisions.filter((d) => d.decision === 'riposte' && d.status !== 'failed').length, limit: this.dailyBudget() },
      decisions: decisions.map((d) => ({ ...d, ad: ads.find((a) => a.id === d.adId) ?? null })),
      counterAds: counterAds.map((c) => ({
        id: c.id,
        adId: c.adId,
        status: c.status,
        trigger: c.trigger,
        mode: c.mode,
        format: c.format,
        goal: c.goal,
        angle: c.angle,
        mediaPlan: c.mediaPlan,
        durationS: c.durationS,
        brand: c.brand.name,
        competitor: c.ad.brand?.name ?? null,
        station: c.ad.station,
        airedAt: c.ad.airedAt,
        offer: c.ad.offer,
        costUsd: costs.find((x) => x.subjectId === c.id)?._sum.costUsd ?? 0,
        createdAt: c.createdAt,
      })),
    };
  }

  /**
   * V10: a riposte asked from the chat ("Prépare une riposte à la dernière pub Carrefour"):
   * the latest analysed airing of that competitor (in the session, else anywhere), answered
   * for the session's persona (else the default one). The spot still waits for human approval.
   */
  async chatRiposte(body: { sessionId?: string | null; competitor?: string; goal?: string; format?: number }) {
    const competitor = body.competitor?.trim();
    if (!competitor) throw new BadRequestException('competitor is required');
    const key = brandKey(competitor);
    const brands = await this.prisma.brand.findMany({ where: { fictional: false, key: { contains: key } }, select: { id: true } });
    if (!brands.length) throw new NotFoundException(`No ad of ${competitor} was heard`);
    const where = { brandId: { in: brands.map((b) => b.id) }, status: 'closed' as const, analysisStatus: 'done' as const };
    const ad =
      (body.sessionId ? await this.prisma.ad.findFirst({ where: { ...where, sessionId: body.sessionId }, orderBy: { airedAt: 'desc' }, include: { brand: true } }) : null) ??
      (await this.prisma.ad.findFirst({ where, orderBy: { airedAt: 'desc' }, include: { brand: true } }));
    if (!ad) throw new NotFoundException(`No analysed ad of ${competitor}`);
    const session = body.sessionId ? await this.prisma.demoSession.findUnique({ where: { id: body.sessionId } }) : null;
    const personaId = session?.personaBrandId ?? (await this.defaultPersonaId());
    if (!personaId) throw new BadRequestException('No fictional advertiser to answer for');
    const goal = GOALS.includes(body.goal as (typeof GOALS)[number]) ? body.goal! : 'counter_offer';
    const ca = await this.counterAds.create(ad.id, { brandId: personaId, goal, format: body.format === 20 ? 20 : 30, trigger: 'chat' });
    await this.audit('chat', 'chat.riposte', `counter_ad:${ca.id}`, { competitor: ad.brand?.name, adId: ad.id });
    return {
      counterAdId: ca.id,
      adId: ad.id,
      sessionId: ad.sessionId,
      competitor: ad.brand?.name ?? competitor,
      station: ad.station,
      airedAt: parisTime(ad.airedAt),
      brand: ca.brand.name,
      status: 'started: the riposte agent is working; the spot will wait for human approval',
    };
  }

  /** Read API (watch agent tools): the session's ripostes so far. */
  async readRipostes(sessionId: string) {
    const past = await this.pastRipostes(sessionId);
    const cas = await this.prisma.counterAd.findMany({ where: { id: { in: past.flatMap((p) => (p.counterAdId ? [p.counterAdId] : [])) } } });
    const offers = await this.prisma.ad.findMany({ where: { id: { in: past.map((p) => p.adId) } }, select: { id: true, offer: true, message: true } });
    return past.map((p) => {
      const ca = cas.find((c) => c.id === p.counterAdId);
      const ad = offers.find((a) => a.id === p.adId);
      return {
        competitor: p.competitor,
        answeredAirTime: parisTime(p.airedAt),
        competitorOffer: ad?.offer ?? null,
        competitorMessage: ad?.message ?? null,
        angle: (ca?.angle as { title?: string } | null)?.title ?? null,
        status: ca?.status ?? 'starting',
      };
    });
  }
}
