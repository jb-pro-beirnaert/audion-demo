import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CostsService } from '../costs/costs.service.js';
import { EventsService } from '../events/events.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { wordsToLines } from '../processing/timeline.js';
import { Buckets, StorageService } from '../storage/storage.service.js';
import { QuotaService } from '../quota/quota.service.js';
import { airingRecommendation, sectorRules } from './context.js';

export const GOALS = ['counter_offer', 'differentiate', 'same_audience'] as const;
export type Goal = (typeof GOALS)[number];
export type Voice = { speakingRate: number; pitch: number };
export type Decision = 'approve' | 'reject' | 'edit';

/** One step event sent by the Mastra `counter-ad` workflow. */
export type CounterAdEvent = {
  attempt: number;
  step: 'context' | 'strategy' | 'copy' | 'critic' | 'voice' | 'approval' | 'error';
  status: string;
  data?: Record<string, unknown> & {
    usage?: { service: string; model: string; inputTokens: number; outputTokens: number; characters?: number; latencyMs?: number }[];
  };
};

const fileName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Plain text of the SSML script, one paragraph per pause. */
const ssmlToText = (ssml: string) =>
  ssml
    .replace(/<break[^>]*>|<\/(s|p)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');

const STATUS_FR: Record<string, string> = {
  running: 'en cours',
  awaiting_approval: 'à valider',
  approved: 'validé',
  rejected: 'refusé',
  failed: 'échec',
};

const DEFAULT_VOICE: Voice = { speakingRate: 1.05, pitch: 0 };

/**
 * Counter-ad (specs/v4): NestJS assembles the context (no AI), starts the Mastra workflow,
 * follows its steps through callbacks and resumes it with the human decision.
 */
@Injectable()
export class CounterAdsService {
  private readonly logger = new Logger(CounterAdsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly events: EventsService,
    private readonly costs: CostsService,
    private readonly storage: StorageService,
    private readonly quota: QuotaService,
  ) {}

  fictionalBrands() {
    return this.prisma.brand.findMany({ where: { fictional: true }, orderBy: { name: 'asc' } });
  }

  private audit(action: string, counterAdId: string, details?: Prisma.InputJsonValue) {
    return this.prisma.auditLog.create({
      data: { actor: 'user', action, target: `counter_ad:${counterAdId}`, details },
    });
  }

  async auditLog(target?: string) {
    const rows = await this.prisma.auditLog.findMany({
      where: target ? { target } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((r) => ({ ...r, id: r.id.toString() })); // BigInt is not JSON
  }

  async create(adId: string, body: { brandId?: string; goal?: string; format?: number; voice?: Voice; trigger?: 'user' | 'watch' | 'chat' }) {
    const ad = await this.prisma.ad.findUnique({ where: { id: adId }, include: { brand: true } });
    if (!ad) throw new NotFoundException('Unknown ad');
    if (ad.status !== 'closed' || !ad.brand) throw new ConflictException('The ad must be closed and analysed first');
    const brand = body.brandId ? await this.prisma.brand.findUnique({ where: { id: body.brandId } }) : null;
    if (!brand?.fictional) throw new BadRequestException('brandId must be a fictional brand');
    if (!GOALS.includes(body.goal as Goal)) throw new BadRequestException(`goal must be one of ${GOALS.join(', ')}`);
    if (body.format !== 20 && body.format !== 30) throw new BadRequestException('format must be 20 or 30');
    await this.quota.consume('counter_ad');

    const counterAd = await this.prisma.counterAd.create({
      data: {
        adId,
        brandId: brand.id,
        goal: body.goal!,
        format: body.format,
        trigger: body.trigger ?? 'user',
        voice: (body.voice ?? DEFAULT_VOICE) as Prisma.InputJsonValue,
      },
    });
    await this.audit('counter_ad.requested', counterAd.id, { adId, brand: brand.name, goal: body.goal, format: body.format, trigger: body.trigger ?? 'user' });
    await this.start(counterAd.id);
    return this.get(counterAd.id);
  }

  /** Step 1 (context, no AI) and workflow start. */
  private async start(id: string) {
    const ca = await this.prisma.counterAd.findUniqueOrThrow({
      where: { id },
      include: { brand: true, ad: { include: { brand: true } } },
    });
    const ad = ca.ad;
    const words = await this.transcriptWords(ad);
    // Competitor history: every airing of the same brand, all sessions.
    const airings = await this.prisma.ad.findMany({
      where: { brandId: ad.brandId, status: 'closed' },
      select: { station: true, airedAt: true },
    });
    const recommendation = airingRecommendation(airings);
    const { rules, requiredLegal } = sectorRules(ca.brand.sector);
    const profile = (ca.brand.profile ?? {}) as { positioning?: string; products?: string[]; tone?: string };
    const input = {
      counterAdId: ca.id,
      sessionId: ad.sessionId,
      attempt: ca.attempt,
      ad: {
        brand: ad.brand!.name,
        advertiser: ad.brand!.advertiser,
        sector: ad.sector ?? ad.brand!.sector,
        station: ad.station,
        message: ad.message,
        offer: ad.offer,
        target: ad.target,
        callToAction: ad.callToAction,
        transcript: wordsToLines(words).map((l) => l.text).join('\n'),
      },
      history: {
        airings: airings.length,
        stations: recommendation.stations.map((s) => s.station),
        slots: recommendation.slots.map((s) => s.slot),
      },
      /** V8: counts behind the history, for the riposte agent's media plan tool. */
      airing: recommendation,
      /** V8: the competitor ad (the riposte agent's read tools exclude it from "other ads"). */
      adId: ad.id,
      brand: {
        name: ca.brand.name,
        sector: ca.brand.sector,
        positioning: profile.positioning ?? '',
        products: profile.products ?? [],
        tone: profile.tone ?? '',
      },
      goal: ca.goal,
      format: ca.format,
      triedAngles: ca.triedAngles,
      rules,
      requiredLegal,
      voice: (ca.voice as Voice | null) ?? DEFAULT_VOICE,
    };
    const runId = `counter-ad-${ca.id}-${ca.attempt}`;
    await this.prisma.counterAd.update({
      where: { id },
      data: { runId, status: 'running', airingRecommendation: recommendation as Prisma.InputJsonValue },
    });
    try {
      await this.mastra('create-run', runId, {});
      await this.mastra('start', runId, { inputData: input });
    } catch (err) {
      await this.fail(id, `Workflow not started: ${(err as Error).message}`);
    }
  }

  /**
   * Words of an ad. An airing recognised by its fingerprint (V7) was never transcribed: then
   * the words of another airing of the same brand that was (the most recent first).
   */
  private async transcriptWords(ad: { id: string; sessionId: string; station: string; startMs: number; endMs: number; brandId: string | null }) {
    const of = (a: { sessionId: string; station: string; startMs: number; endMs: number }) =>
      this.prisma.transcriptWord.findMany({
        where: { sessionId: a.sessionId, station: a.station, startMs: { gte: a.startMs, lt: a.endMs } },
        orderBy: { startMs: 'asc' },
        select: { word: true, startMs: true, endMs: true },
      });
    const own = await of(ad);
    if (own.length || !ad.brandId) return own;
    const others = await this.prisma.ad.findMany({
      where: { brandId: ad.brandId, status: 'closed', source: 'detector', id: { not: ad.id } },
      orderBy: { airedAt: 'desc' },
      take: 5,
    });
    for (const other of others) {
      const words = await of(other);
      if (words.length) return words;
    }
    return own;
  }

  private async mastra(path: string, runId: string, body: unknown) {
    const url = `${this.config.getOrThrow<string>('AGENTS_URL')}/api/workflows/counter-ad/${path}?runId=${encodeURIComponent(runId)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Mastra ${path} HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }

  private async fail(id: string, error: string) {
    this.logger.error(`Counter-ad ${id}: ${error}`);
    const ca = await this.prisma.counterAd.update({ where: { id }, data: { status: 'failed', error } });
    this.emitStep(ca.id, ca.attempt, { step: 'error', status: 'failed', data: { message: error } });
  }

  private async sessionOf(id: string) {
    const ca = await this.prisma.counterAd.findUnique({ where: { id }, select: { ad: { select: { sessionId: true } } } });
    return ca?.ad.sessionId ?? '';
  }

  private emitStep(id: string, attempt: number, e: Omit<CounterAdEvent, 'attempt'>) {
    void this.sessionOf(id).then((sessionId) =>
      this.events.emit('counter_ad.step', sessionId, { counterAdId: id, attempt, ...e }),
    );
  }

  /** Callback from the workflow: stores the step, relays it over SSE, records costs. */
  async handleEvent(id: string, e: CounterAdEvent) {
    const ca = await this.prisma.counterAd.findUnique({ where: { id }, include: { ad: { select: { sessionId: true } } } });
    if (!ca || e.attempt !== ca.attempt) return; // deleted, or an older attempt (angle changed)
    const d = e.data ?? {};
    const steps = [...((ca.steps as unknown[]) ?? []), { step: e.step, status: e.status, at: new Date().toISOString(), data: d }];
    const data: Prisma.CounterAdUpdateInput = { steps: steps as Prisma.InputJsonValue };

    // V8: the agents say which mode produced the counter-ad and which agent run to show.
    if (e.step === 'context' && typeof d.mode === 'string') {
      data.mode = d.mode;
      if (typeof d.runId === 'string') data.agentRunId = d.runId;
    }
    if (e.step === 'strategy' && e.status === 'done' && d.mediaPlan) {
      data.mediaPlan = d.mediaPlan as Prisma.InputJsonValue;
    }
    if (e.step === 'strategy' && e.status === 'done') {
      data.angle = d.angle as Prisma.InputJsonValue;
      data.angles = d.angles as Prisma.InputJsonValue;
      data.justification = d.justification as string;
      data.langfuseTraceId = (d.traceId as string | undefined) ?? null;
    }
    if (e.step === 'copy' && e.status === 'done') {
      data.ssml = d.ssml as string;
      data.voiceDirections = d.voiceDirections as string;
      data.rewrites = Math.max(0, Number(d.n ?? 1) - 1);
    }
    if (e.step === 'critic' && e.status === 'done') {
      data.criticNotes = { notes: d.notes, checks: d.checks, judgement: d.judgement, average: d.average, pass: d.pass } as Prisma.InputJsonValue;
    }
    if (e.step === 'voice' && e.status === 'done' && d.spot) {
      const spot = d.spot as { key: string; durationS: number; speakingRate: number; pitch: number; provider: string };
      data.spotKey = spot.key;
      data.durationS = spot.durationS;
      data.voice = { speakingRate: spot.speakingRate, pitch: spot.pitch, provider: spot.provider };
      if (typeof d.ssml === 'string') data.ssml = d.ssml;
    }
    if (e.step === 'approval') {
      if (e.status === 'waiting') data.status = 'awaiting_approval';
      if (e.status === 'approved') data.status = 'approved';
      if (e.status === 'rejected') data.status = 'rejected';
    }
    if (e.step === 'error') {
      data.status = 'failed';
      data.error = typeof d.message === 'string' ? d.message : 'unknown error';
    }
    const updated = await this.prisma.counterAd.update({ where: { id }, data });

    for (const u of d.usage ?? []) {
      if (u.service === 'tts') await this.costs.recordTts(ca.ad.sessionId, u.model, u.characters ?? 0);
      else await this.costs.recordTokens('counter_ad', ca.ad.sessionId, u.model, u.inputTokens, u.outputTokens, u.latencyMs);
    }
    const { usage: _usage, ...rest } = d;
    this.events.emit('counter_ad.step', ca.ad.sessionId, { counterAdId: id, attempt: e.attempt, step: e.step, status: e.status, data: rest });
    if (e.step === 'approval' && e.status === 'waiting') {
      this.events.emit('counter_ad.ready', ca.ad.sessionId, await this.view(updated.id));
    }
  }

  private async view(id: string) {
    const ca = await this.prisma.counterAd.findUniqueOrThrow({ where: { id }, include: { brand: true } });
    return {
      ...ca,
      spotUrl: ca.spotKey ? await this.storage.signedUrl(Buckets.spots, ca.spotKey) : null,
    };
  }

  async get(id: string) {
    const ca = await this.prisma.counterAd.findUnique({ where: { id } });
    if (!ca) throw new NotFoundException('Unknown counter-ad');
    return this.view(id);
  }

  async forAd(adId: string) {
    const list = await this.prisma.counterAd.findMany({ where: { adId }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    return Promise.all(list.map((c) => this.view(c.id)));
  }

  /** Human decision (approve, reject, edit the text) — logged, then the workflow resumes. */
  async decide(id: string, body: { decision?: Decision; text?: string; voice?: Voice }) {
    const ca = await this.prisma.counterAd.findUnique({ where: { id } });
    if (!ca) throw new NotFoundException('Unknown counter-ad');
    if (!['approve', 'reject', 'edit'].includes(body.decision ?? '')) throw new BadRequestException('decision must be approve, reject or edit');
    if (ca.status !== 'awaiting_approval') throw new ConflictException(`The counter-ad is ${ca.status}, not awaiting approval`);
    if (body.decision === 'edit' && !body.text?.trim() && !body.voice) throw new BadRequestException('edit needs a new text or voice settings');

    await this.audit(`counter_ad.${body.decision}`, id, {
      attempt: ca.attempt,
      ...(body.text ? { text: body.text } : {}),
      ...(body.voice ? { voice: body.voice } : {}),
      spotKey: ca.spotKey,
    });
    if (body.decision === 'edit') {
      await this.prisma.counterAd.update({
        where: { id },
        data: { status: 'running', ...(body.voice ? { voice: body.voice as Prisma.InputJsonValue } : {}) },
      });
    }
    try {
      await this.mastra('resume', ca.runId!, {
        step: 'approval',
        resumeData: {
          decision: body.decision,
          ssml: ca.ssml ?? undefined,
          text: body.text?.trim() || undefined,
          voice: body.voice,
          spotKey: ca.spotKey ?? undefined,
        },
      });
    } catch (err) {
      await this.fail(id, `Workflow not resumed: ${(err as Error).message}`);
    }
    return this.get(id);
  }

  /** V8 export: the spot as an MP3 attachment (the user airs it through their own channels). */
  async spotFile(id: string) {
    const ca = await this.prisma.counterAd.findUnique({ where: { id }, include: { brand: true } });
    if (!ca?.spotKey) throw new NotFoundException('No spot for this counter-ad');
    return { body: await this.storage.getBuffer(Buckets.spots, ca.spotKey), name: `${fileName(ca.brand.name)}-${ca.format}s.mp3` };
  }

  /** V8 export: the brief (Markdown, French): angle, script, voice, legal notice, media plan. */
  async brief(id: string) {
    const ca = await this.prisma.counterAd.findUnique({ where: { id }, include: { brand: true, ad: { include: { brand: true } } } });
    if (!ca) throw new NotFoundException('Unknown counter-ad');
    const angle = ca.angle as { title?: string; idea?: string } | null;
    const plan = (ca.mediaPlan ?? null) as { stations?: string[]; slots?: string[]; airingsPerDay?: number; rationale?: string } | null;
    const rec = (ca.airingRecommendation ?? null) as { stations?: { station: string }[]; slots?: { slot: string }[]; rationale?: string } | null;
    const { requiredLegal } = sectorRules(ca.brand.sector);
    const text = ca.ssml ? ssmlToText(ca.ssml) : '—';
    const lines = [
      `# Riposte ${ca.brand.name} — spot ${ca.format} s`,
      '',
      `Réponse à la publicité ${ca.ad.brand?.name ?? '—'} entendue sur ${ca.ad.station.toUpperCase()}.`,
      `Statut : ${STATUS_FR[ca.status] ?? ca.status}. Généré le ${new Date().toISOString().slice(0, 10)}.`,
      '',
      '## Angle',
      `**${angle?.title ?? '—'}** — ${angle?.idea ?? ''}`,
      '',
      ca.justification ?? '',
      '',
      '## Texte',
      text,
      '',
      '## Voix',
      ca.voiceDirections ?? '—',
      '',
      '## Mention légale',
      requiredLegal ?? 'Aucune mention obligatoire pour ce secteur.',
      '',
      '## Plan média proposé',
      plan
        ? [
            `- Stations : ${(plan.stations ?? []).map((s) => s.toUpperCase()).join(', ') || '—'}`,
            `- Créneaux : ${(plan.slots ?? []).join(', ') || '—'}`,
            `- Passages par jour : ${plan.airingsPerDay ?? '—'}`,
            `- Pourquoi : ${plan.rationale ?? '—'}`,
          ].join('\n')
        : [
            `- Stations : ${(rec?.stations ?? []).map((s) => s.station.toUpperCase()).join(', ') || '—'}`,
            `- Créneaux : ${(rec?.slots ?? []).map((s) => s.slot).join(', ') || '—'}`,
            `- Pourquoi : ${rec?.rationale ?? '—'}`,
          ].join('\n'),
      '',
      '_Proposition générée par les agents Audion, à diffuser par vos propres moyens après validation._',
      '',
    ];
    return { body: lines.join('\n'), name: `${fileName(ca.brand.name)}-brief.md` };
  }

  /** Restarts with a new strategist run that excludes every angle tried so far. */
  async changeAngle(id: string) {
    const ca = await this.prisma.counterAd.findUnique({ where: { id } });
    if (!ca) throw new NotFoundException('Unknown counter-ad');
    if (ca.status === 'running') throw new ConflictException('Wait for the current run to finish');
    if (ca.status === 'approved') throw new ConflictException('An approved counter-ad cannot change angle');
    const angle = (ca.angle as { title?: string } | null)?.title;
    const triedAngles = angle && !ca.triedAngles.includes(angle) ? [...ca.triedAngles, angle] : ca.triedAngles;
    await this.audit('counter_ad.change_angle', id, { attempt: ca.attempt, excluded: triedAngles });
    await this.prisma.counterAd.update({
      where: { id },
      data: {
        attempt: ca.attempt + 1,
        triedAngles,
        status: 'running',
        angle: Prisma.DbNull,
        angles: Prisma.DbNull,
        justification: null,
        ssml: null,
        voiceDirections: null,
        criticNotes: Prisma.DbNull,
        spotKey: null,
        durationS: null,
        rewrites: 0,
        error: null,
        steps: [],
        mediaPlan: Prisma.DbNull,
        agentRunId: null,
      },
    });
    await this.start(id);
    return this.get(id);
  }
}
