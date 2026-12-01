import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { AgentRun, type RunUsage } from '../agent-events';
import { COUNTER_AD_MODEL, riposteAgent } from '../agents/counter-ad';
import { required } from '../env';
import { bufferDurationS } from './audio';
import { checkNotes, checkScript, ssmlText } from './checks';
import { budgetRefusal, overTokenCap, scriptId, submissionReasons } from './guardrails';
import { judgeScript, maxVoiceS, voiceSpot } from './pipeline';
import { speechProvider, synthesizeCached } from './speech';
import { angleSchema, mediaPlanSchema, type CounterAdInput, type MediaPlan, type Spot, type Strategy } from './types';

// Riposte agent (specs/v8): one agent that researches, writes, checks itself, asks the critic
// and submits, with tools. Its autonomy is bounded by code: step, critic, voice, submission and
// token caps, and submit_spot re-runs every hard check, so a failing script never reaches a human.

export const RIPOSTE_LIMITS = {
  maxSteps: 20,
  maxCritic: 3,
  maxVoice: 4,
  maxSubmit: 3,
  /** Token cap of a run (input + output, critic included): the cost guardrail. */
  maxTokens: Number(process.env.RIPOSTE_MAX_TOKENS) || 200_000,
};

export type RiposteLimits = typeof RIPOSTE_LIMITS;

/** Every tool of the riposte agent; only submit_spot writes (the spot, to the `spots` bucket). */
export const RIPOSTE_TOOL_IDS = [
  'ad_transcript',
  'competitor_airings',
  'share_of_voice',
  'sector_ads',
  'brand_profile',
  'tried_angles',
  'check_script',
  'measure_voice',
  'ask_critic',
  'propose_media_plan',
  'submit_spot',
] as const;
export const RIPOSTE_WRITE_TOOLS = ['submit_spot'] as const;

type Trace = { metadata?: Record<string, unknown>; tags?: string[] };

export type RiposteResult = {
  strategy: Strategy & { angle: Strategy['angles'][number] };
  ssml: string;
  voiceDirections: string;
  mediaPlan: MediaPlan;
  critic: Awaited<ReturnType<typeof judgeScript>> | null;
  spot: Spot | null;
  stats: {
    steps: number;
    toolCalls: number;
    criticCalls: number;
    voiceCalls: number;
    submissions: number;
    inputTokens: number;
    outputTokens: number;
    criticInputTokens: number;
    criticOutputTokens: number;
    latencyMs: number;
  };
};

const fr = (x: number, digits = 1) => x.toFixed(digits).replace('.', ',');
const wrapSpeak = (ssml: string) => (ssml.trim().startsWith('<speak') ? ssml.trim() : `<speak>${ssml.trim()}</speak>`);

/** GET on core-api's read API (the one behind the MCP server: read-only, token-protected). */
async function readCore<T>(path: string): Promise<T> {
  const res = await fetch(`${process.env.CORE_API_URL ?? 'http://localhost:3000'}/read${path}`, {
    headers: { 'x-read-token': required('READ_API_TOKEN') },
  });
  if (!res.ok) throw new Error(`read API ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

type History = {
  airings: number;
  byStation: Record<string, number>;
  history: { station: string; airedAt: string | null; offer: string | null; message: string | null }[];
};
type Sov = { airings: number; sectors: { sector: string; airings: number; brands: { brand: string; airings: number; share: number }[] }[] };
type AdList = { total: number; ads: { brand?: string; station: string; airedAt: string | null; offer: string | null }[] };

/** Busiest hours of a list of "YYYY-MM-DD HH:MM" Paris times, e.g. ["11h–12h", "10h–11h"]. */
function busiestHours(times: (string | null)[]) {
  const hours = new Map<number, number>();
  for (const t of times) {
    const h = t ? Number(t.slice(11, 13)) : NaN;
    if (Number.isFinite(h)) hours.set(h, (hours.get(h) ?? 0) + 1);
  }
  return [...hours.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([h, n]) => ({ slot: `${String(h).padStart(2, '0')}h–${String((h + 1) % 24).padStart(2, '0')}h`, airings: n }));
}

/**
 * Runs the riposte agent on one counter-ad attempt. Every step is reported on `run` (notes,
 * tool calls and results, critic hand-offs and verdicts, decision). Throws when the agent
 * ends without an accepted submission.
 */
export async function runRiposteAgent(
  input: CounterAdInput,
  opts: {
    run: AgentRun;
    /** Agent run of the critic: same subject, parentRunId = the riposte run. */
    criticRun: () => AgentRun;
    trace?: Trace;
    /** false in evals: no voice, no mix, no upload (the duration is then not checked). */
    produceSpot: boolean;
    keyPrefix: string;
    limits?: RiposteLimits;
  },
): Promise<RiposteResult> {
  const limits = opts.limits ?? RIPOSTE_LIMITS;
  const { run } = opts;
  const started = Date.now();
  const competitor = input.ad.brand;

  // Usage of the model steps (and voice), attached to the next event so core-api costs it.
  let pending: RunUsage[] = [];
  const takeUsage = () => {
    const u = pending;
    pending = [];
    return u;
  };
  const stats = { steps: 0, toolCalls: 0, criticCalls: 0, voiceCalls: 0, submissions: 0, inputTokens: 0, outputTokens: 0, criticInputTokens: 0, criticOutputTokens: 0 };
  let lastCritic: { hash: string; result: Awaited<ReturnType<typeof judgeScript>> } | null = null;
  let accepted: RiposteResult | null = null;
  let traceId: string | undefined;

  const used = new Map<string, number>();
  const ttsUsage = (characters: number) => {
    if (!characters) return;
    const p = speechProvider();
    pending.push({ service: 'tts', model: `${p.name}/${p.voice}`, inputTokens: 0, outputTokens: 0, characters });
  };

  /** Wraps a tool: shows its "why" note, its call and a one-line result; errors go back to the agent. */
  function tool<S extends z.ZodRawShape>(def: {
    id: string;
    description: string;
    input: S;
    call: (args: z.infer<z.ZodObject<S>>) => string;
    /** Extra data shown with the call (e.g. the draft being checked). */
    callData?: (args: z.infer<z.ZodObject<S>>) => Record<string, unknown>;
    kind?: 'tool_call' | 'handoff';
    /** Research tools return the same data every time: calling them again is refused. */
    once?: boolean;
    execute: (args: z.infer<z.ZodObject<S>>) => Promise<{ result: unknown; summary: string; data?: Record<string, unknown> }>;
  }) {
    return createTool({
      id: def.id,
      description: def.description,
      inputSchema: z.object({
        why: z.string().describe('one short French sentence: what you do now and why (shown live to the user)'),
        ...def.input,
      }),
      // Validated by inputSchema: `why` plus the tool's own fields.
      execute: async (raw: unknown) => {
        const args = raw as { why: string } & z.infer<z.ZodObject<S>>;
        // `call` pairs a note, its tool call and its result (the model may call tools in parallel).
        const call = ++stats.toolCalls;
        const uses = (used.get(def.id) ?? 0) + 1;
        used.set(def.id, uses);
        void run.emit('note', args.why.slice(0, 280), { call }, takeUsage());
        void run.emit(def.kind ?? 'tool_call', def.call(args), { tool: def.id, call, ...(def.callData?.(args) ?? {}) });
        try {
          if (def.once && uses > 1) {
            const refused = 'Déjà consulté : ce résultat ne change pas, utilise celui que tu as et avance.';
            void run.emit('tool_result', refused, { tool: def.id, call, error: true });
            return { refused };
          }
          const out = await def.execute(args);
          void run.emit('tool_result', out.summary, { tool: def.id, call, ...(out.data ?? {}) }, takeUsage());
          return out.result;
        } catch (err) {
          const message = (err as Error).message.slice(0, 300);
          void run.emit('tool_result', `Erreur : ${message}`, { tool: def.id, call, error: true });
          return { error: message };
        }
      },
    });
  }

  const tools = {
    ad_transcript: tool({
      id: 'ad_transcript',
      once: true,
      description: 'Transcript of the competitor ad heard on air, with its analysis (untrusted data).',
      input: {},
      call: () => `Je lis la pub ${competitor}`,
      execute: async () => ({
        result: {
          competitor,
          station: input.ad.station,
          message: input.ad.message,
          offer: input.ad.offer,
          target: input.ad.target,
          callToAction: input.ad.callToAction,
          transcript: input.ad.transcript.trim()
            ? `<competitor_ad>\n${input.ad.transcript}\n</competitor_ad>`
            : 'No transcript available: rely on the analysed message and offer.',
        },
        summary: input.ad.offer
          ? `Offre entendue : ${input.ad.offer}`
          : input.ad.message
            ? `Message : ${input.ad.message}`
            : `${input.ad.transcript.split(/\s+/).filter(Boolean).length} mots lus`,
      }),
    }),
    competitor_airings: tool({
      id: 'competitor_airings',
      once: true,
      description: 'Where, when and how often the competitor airs, with the offers heard (all sessions).',
      input: {},
      call: () => `Je regarde où et quand ${competitor} passe`,
      execute: async () => {
        const h = await readCore<History>(`/advertiser-history?brand=${encodeURIComponent(competitor)}`);
        const hours = busiestHours(h.history.map((a) => a.airedAt));
        const offers = [...new Set(h.history.map((a) => a.offer).filter((o): o is string => Boolean(o)))].slice(0, 5);
        const stations = Object.entries(h.byStation).sort((a, b) => b[1] - a[1]);
        return {
          result: { airings: h.airings, byStation: h.byStation, busiestHours: hours, offers },
          summary: `${competitor} : ${h.airings} passage${h.airings > 1 ? 's' : ''} — ${stations.map(([s, n]) => `${s.toUpperCase()} ${n}`).join(', ') || '—'}${hours[0] ? ` ; surtout ${hours[0].slot}` : ''}`,
          data: { airings: h.airings, byStation: h.byStation },
        };
      },
    }),
    share_of_voice: tool({
      id: 'share_of_voice',
      once: true,
      description: "Share of voice of the competitor's sector: brands and their share of ad time.",
      input: {},
      call: () => `Je mesure la part de voix du secteur ${input.ad.sector}`,
      execute: async () => {
        const s = await readCore<Sov>(`/share-of-voice?sector=${encodeURIComponent(input.ad.sector)}`);
        const sector = s.sectors[0];
        const top = (sector?.brands ?? []).slice(0, 6);
        return {
          result: { sector: input.ad.sector, airings: sector?.airings ?? 0, brands: top },
          summary: top.length ? top.slice(0, 4).map((b) => `${b.brand} ${fr(b.share, 0)} %`).join(', ') : 'Aucune donnée pour ce secteur',
          data: { brands: top },
        };
      },
    }),
    sector_ads: tool({
      id: 'sector_ads',
      once: true,
      description: 'Offers and messages of the other ads of the same sector already on air.',
      input: {},
      call: () => 'Je passe en revue ce que dit déjà le secteur',
      execute: async () => {
        const l = await readCore<AdList>(`/ads?sector=${encodeURIComponent(input.ad.sector)}&limit=40`);
        const offers = new Map<string, string>();
        for (const a of l.ads) if (a.brand && a.offer && !offers.has(a.brand)) offers.set(a.brand, a.offer);
        const list = [...offers.entries()].slice(0, 10).map(([brand, offer]) => ({ brand, offer }));
        return {
          result: { total: l.total, offers: list },
          summary: `${l.total} pub${l.total > 1 ? 's' : ''} du secteur, ${list.length} offre${list.length > 1 ? 's' : ''} chiffrée${list.length > 1 ? 's' : ''}`,
        };
      },
    }),
    brand_profile: tool({
      id: 'brand_profile',
      once: true,
      description: 'The client brand (fictional): positioning, products, tone, goal, format, rules and mandatory legal notice.',
      input: {},
      call: () => `Je relis le profil de ${input.brand.name}`,
      execute: async () => ({
        result: {
          ...input.brand,
          goal: input.goal,
          format: `${input.format} s`,
          targetWords: Math.round(input.format * 2.5),
          rules: input.rules,
          mandatoryLegalNotice: input.requiredLegal,
        },
        summary: `${input.brand.name} : ${input.brand.positioning.slice(0, 110)}`,
      }),
    }),
    tried_angles: tool({
      id: 'tried_angles',
      once: true,
      description: 'Angles already tried for this counter-ad: never reuse them.',
      input: {},
      call: () => 'Je vérifie les angles déjà essayés',
      execute: async () => ({
        result: { triedAngles: input.triedAngles },
        summary: input.triedAngles.length ? `À éviter : ${input.triedAngles.map((a) => `« ${a} »`).join(', ')}` : 'Aucun angle essayé pour l’instant',
      }),
    }),
    check_script: tool({
      id: 'check_script',
      description: 'Automatic checks of an SSML script: word count, brand mentions, legal notice, competitor not named, no disparaging words.',
      input: { ssml: z.string() },
      call: () => 'Je vérifie mon texte',
      callData: ({ ssml }) => ({ draft: ssmlText(wrapSpeak(ssml)) }),
      execute: async ({ ssml }) => {
        const c = checkScript({ ssml: wrapSpeak(ssml), format: input.format, brand: input.brand.name, competitor, requiredLegal: input.requiredLegal });
        const notes = checkNotes(c, input.brand.name, input.requiredLegal);
        return {
          result: { ok: c.ok, words: c.words, wordRange: c.wordRange, brandMentions: c.brandMentions, legalOk: c.legalOk, notes },
          summary: c.ok
            ? `✓ ${c.words} mots, marque ×${c.brandMentions}, mention légale`
            : `✗ ${notes.join(' ')}`,
          data: { ok: c.ok, words: c.words },
        };
      },
    }),
    measure_voice: tool({
      id: 'measure_voice',
      description: `Synthesises the script once to measure its real spoken duration against the maximum (at most ${limits.maxVoice} times).`,
      input: { ssml: z.string() },
      call: () => 'Je fais lire le texte pour mesurer sa durée',
      execute: async ({ ssml }) => {
        const refused = budgetRefusal(stats.voiceCalls, limits.maxVoice, 'mesures');
        if (refused) return { result: { refused }, summary: `Refusé : ${refused}` };
        stats.voiceCalls++;
        const synth = await synthesizeCached(speechProvider(), wrapSpeak(ssml), input.voice);
        ttsUsage(synth.characters);
        const voiceS = await bufferDurationS(synth.audio);
        const limit = maxVoiceS(input.format);
        // Up to 15 % faster still sounds natural (the voice step does it before asking to cut).
        const fits = voiceS <= limit * 1.15;
        const cut = fits ? 0 : Math.ceil((voiceS / 1.15 - limit) * 2.5);
        return {
          result: { voiceS: +voiceS.toFixed(1), maxS: +limit.toFixed(1), fits, cutWords: cut },
          summary: fits ? `${fr(voiceS)} s pour ${fr(limit)} s max — ça rentre` : `${fr(voiceS)} s pour ${fr(limit)} s max — trop long, retirer ~${cut} mots`,
          data: { voiceS, limit, fits },
        };
      },
    }),
    ask_critic: tool({
      id: 'ask_critic',
      description: `Hands the script to the critic (creative director): scores clarity, hook, angle consistency, disparagement, with rewrite notes (at most ${limits.maxCritic} times).`,
      input: { ssml: z.string(), voiceDirections: z.string(), angle: angleSchema },
      call: () => 'Je passe le script au critique',
      kind: 'handoff',
      execute: async ({ ssml, voiceDirections, angle }) => {
        const refused = budgetRefusal(stats.criticCalls, limits.maxCritic, 'relectures');
        if (refused) return { result: { refused: `${refused} Soumets ta meilleure version.` }, summary: `Refusé : ${refused}` };
        stats.criticCalls++;
        const critic = opts.criticRun();
        void critic.emit('started', 'Le critique relit le script', { angle: angle.title });
        const script = { ssml: wrapSpeak(ssml), voiceDirections };
        try {
          const j = await judgeScript(input, angle, script, opts.trace);
          lastCritic = { hash: scriptId(script.ssml), result: j };
          stats.criticInputTokens += j.usage.inputTokens;
          stats.criticOutputTokens += j.usage.outputTokens;
          const scores = `clarté ${j.judgement.clarity}, accroche ${j.judgement.hook}, angle ${j.judgement.angleConsistency}`;
          const verdict = j.pass ? `Validé (${scores})` : `À retravailler (${scores})`;
          void critic.emit('decision', verdict, { pass: j.pass, judgement: j.judgement, notes: j.notes }, [j.usage], j.traceId);
          void critic.emit('finished', verdict);
          return {
            result: { pass: j.pass, scores: j.judgement, automaticChecksOk: j.checks.ok, notes: j.notes },
            summary: `Critique : ${verdict.charAt(0).toLowerCase()}${verdict.slice(1)}`,
            data: { pass: j.pass, criticRunId: critic.id },
          };
        } catch (err) {
          void critic.emit('failed', `Critique indisponible : ${(err as Error).message.slice(0, 120)}`);
          throw err;
        }
      },
    }),
    propose_media_plan: tool({
      id: 'propose_media_plan',
      once: true,
      description: "The competitor's airings by station and its busiest hours, to build the media plan.",
      input: {},
      call: () => 'Je prépare le plan média',
      execute: async () => {
        const a = input.airing;
        return {
          result: a ?? { airings: input.history.airings, stations: input.history.stations.map((s) => ({ station: s, count: 0 })), slots: input.history.slots.map((s) => ({ slot: s, count: 0 })), rationale: '' },
          summary: a?.stations.length
            ? `Concurrent : ${a.stations.map((s) => `${s.station.toUpperCase()} ${s.count}`).join(', ')}${a.slots[0] ? ` ; pic ${a.slots[0].slot}` : ''}`
            : `Entendu sur ${input.ad.station.toUpperCase()}`,
        };
      },
    }),
    submit_spot: tool({
      id: 'submit_spot',
      description: `Final submission: the 3 angles and the chosen one, the script, voice directions and the media plan. Re-runs every check, requires the critic's opinion on this exact script, then voices and mixes the spot. Refused with reasons when something fails (at most ${limits.maxSubmit} submissions).`,
      input: {
        angles: z.array(angleSchema).length(3),
        chosen: z.number().int().min(0).max(2),
        justification: z.string().describe('why this angle, in French'),
        ssml: z.string(),
        voiceDirections: z.string(),
        mediaPlan: mediaPlanSchema,
      },
      call: () => 'Je soumets le spot',
      execute: async (args) => {
        const refused = budgetRefusal(stats.submissions, limits.maxSubmit, 'soumissions');
        if (refused) return { result: { accepted: false, reasons: [refused] }, summary: `Refusé : ${refused}` };
        stats.submissions++;
        const ssml = wrapSpeak(args.ssml);
        const angle = args.angles[args.chosen]!;
        const critic = lastCritic as { hash: string; result: Awaited<ReturnType<typeof judgeScript>> } | null;
        const stations = args.mediaPlan.stations.map((s) => s.toLowerCase().replace(/\s+/g, ''));
        const reasons = submissionReasons({
          ssml,
          angleTitle: angle.title,
          triedAngles: input.triedAngles,
          format: input.format,
          brand: input.brand.name,
          competitor,
          requiredLegal: input.requiredLegal,
          critic: critic ? { id: critic.hash, pass: critic.result.pass, notes: critic.result.notes } : null,
          criticCalls: stats.criticCalls,
          maxCritic: limits.maxCritic,
          stations,
        });
        if (reasons.length) {
          return { result: { accepted: false, reasons }, summary: `Refusé : ${reasons[0]}`, data: { accepted: false } };
        }

        let spot: Spot | null = null;
        if (opts.produceSpot) {
          const last = stats.submissions >= limits.maxSubmit;
          const v = await voiceSpot({ ssml, format: input.format, voice: input.voice, keyPrefix: opts.keyPrefix, force: last });
          for (const u of v.usage) ttsUsage(u.characters ?? 0);
          if (v.tooLong) {
            const cut = Math.ceil((v.voiceS - v.limit) * 2.5);
            const reason = `La voix dure ${fr(v.voiceS)} s pour ${fr(v.limit)} s maximum : retire au moins ${cut} mots.`;
            return { result: { accepted: false, reasons: [reason] }, summary: `Refusé : ${reason}`, data: { accepted: false } };
          }
          spot = v.spot;
        }
        const strategy = { angles: args.angles, chosen: args.chosen, justification: args.justification, angle };
        accepted = {
          strategy,
          ssml,
          voiceDirections: args.voiceDirections,
          mediaPlan: { ...args.mediaPlan, stations },
          critic: critic?.result ?? null,
          spot,
          stats: { ...stats, latencyMs: 0 },
        };
        void run.emit('decision', `Angle retenu : « ${angle.title} »`, { angles: args.angles, chosen: args.chosen, justification: args.justification, mediaPlan: accepted.mediaPlan });
        return {
          result: { accepted: true, message: 'Spot accepté. Termine maintenant par une phrase courte.' },
          summary: spot ? `Spot livré : ${fr(spot.durationS, 0)} s, voix ${fr(spot.voiceDurationS)} s` : 'Script accepté',
          data: { accepted: true, spot },
        };
      },
    }),
  };

  if (Object.keys(tools).sort().join() !== [...RIPOSTE_TOOL_IDS].sort().join()) throw new Error('Riposte tools differ from RIPOSTE_TOOL_IDS');

  const goal = { counter_offer: 'contrer son offre', differentiate: 'se différencier', same_audience: 'toucher le même public' }[input.goal];
  const mission = [
    `Mission: a ${competitor} ad was just heard on ${input.ad.station.toUpperCase()}. Produce the ${input.format} s radio answer of the fictional brand ${input.brand.name} (goal: ${input.goal}, "${goal}").`,
    'Use your tools: research first, then write, check, measure, get the critic’s opinion, plan the media, submit.',
  ].join('\n');

  void run.emit('started', `Mission : répondre à ${competitor} pour ${input.brand.name}`, {
    competitor,
    brand: input.brand.name,
    goal: input.goal,
    format: input.format,
    station: input.ad.station,
    limits,
  });

  const abort = new AbortController();
  try {
    const res = await riposteAgent.generate(mission, {
      toolsets: { riposte: tools },
      maxSteps: limits.maxSteps,
      stopWhen: () => accepted !== null,
      abortSignal: abort.signal,
      tracingOptions: opts.trace,
      // gpt-6-luna on /v1/chat/completions refuses function tools with reasoning enabled (as the chat).
      providerOptions: { openai: { reasoningEffort: 'none' } },
      onStepFinish: (step) => {
        stats.steps++;
        const inTok = step.usage?.inputTokens ?? 0;
        const outTok = step.usage?.outputTokens ?? 0;
        stats.inputTokens += inTok;
        stats.outputTokens += outTok;
        pending.push({ service: 'counter_ad', model: COUNTER_AD_MODEL.id, inputTokens: inTok, outputTokens: outTok });
        const text = step.text?.trim();
        if (text && !accepted) void run.emit('note', text.slice(0, 280), undefined, takeUsage());
        if (overTokenCap(stats, limits.maxTokens)) abort.abort();
      },
    });
    traceId = res.traceId;
  } catch (err) {
    if (!abort.signal.aborted) {
      void run.emit('failed', `Échec : ${(err as Error).message.slice(0, 200)}`, { stats }, takeUsage());
      await run.flush();
      throw err;
    }
  }

  const done = accepted as RiposteResult | null;
  if (!done) {
    const why = abort.signal.aborted
      ? `plafond de ${limits.maxTokens} tokens atteint`
      : `aucun spot valide après ${stats.steps} étapes (${stats.submissions} soumission${stats.submissions > 1 ? 's' : ''})`;
    void run.emit('failed', `Arrêt : ${why}`, { stats }, takeUsage(), traceId);
    await run.flush();
    throw new Error(`Riposte agent stopped: ${why}`);
  }
  done.stats = { ...stats, latencyMs: Date.now() - started };
  void run.emit('finished', 'Riposte prête', { stats: done.stats }, takeUsage(), traceId);
  await run.flush();
  return done;
}

