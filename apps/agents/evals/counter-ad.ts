// Counter-ad eval (V4, V8): on a set of reference ads of the test set, run both modes on the
// same input and compare them — the V4 pipeline (strategist → copywriter ⇄ critic, 3 attempts)
// and the V8 riposte agent (tools, self-checks, critic, submission). Reports the automatic
// checks, the LLM judge, critic reviews, steps, tool calls, cost and latency.
// No spot is mixed or uploaded; the agent's measure_voice tool does synthesise (TTS cost).
// The agent's research tools read core-api (CORE_API_URL, READ_API_TOKEN): core-api must run.
//
// Usage (from apps/agents): npm run eval:counter-ad
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentRun, silentPost } from '../src/mastra/agent-events';
import { checkScript } from '../src/mastra/counter-ad/checks';
import { judgeScript, runStrategy, writeScript } from '../src/mastra/counter-ad/pipeline';
import { runRiposteAgent } from '../src/mastra/counter-ad/riposte';
import type { CounterAdInput } from '../src/mastra/counter-ad/types';
import { mastra } from '../src/mastra/index';
import { MAX_ATTEMPTS } from '../src/mastra/workflows/counter-ad';
import { wordsToLines, type Word } from '../../core-api/src/processing/timeline';
import { sectorRules } from '../../core-api/src/counter-ads/context';
import { pool, sendToLangfuse } from './lib/langfuse';
import { saveResult } from './lib/results';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const TRANSCRIPTS = join(ROOT, 'evals', 'cache', 'transcripts', 'voxtral');

// Same fictional brands as the seed (apps/core-api/prisma/migrations/*_v4_counter_ad).
const BRANDS = {
  crousty: { name: 'Crousty Chicken', sector: 'fast_food', positioning: 'Le poulet croustillant fait maison, mariné 12 heures, à prix doux, pour les jeunes et les familles.', products: ['tenders croustillants', 'burger Crousty', 'menu étudiant à 6,90 €'], tone: 'fun, énergique, complice' },
  panier: { name: 'Panier Volta', sector: 'retail', positioning: 'Le supermarché de proximité qui mise sur les produits locaux et les prix justes, sans carte de fidélité.', products: ['fruits et légumes de saison', 'produits locaux', 'drive gratuit'], tone: 'chaleureux, simple, malin' },
  nebula: { name: 'Nébula Mobile', sector: 'telecom', positioning: 'L’opérateur sans engagement et sans surprise : un prix fixe à vie, la 5G incluse.', products: ['forfait 5G 100 Go à 9,99 € à vie', 'box fibre sans engagement'], tone: 'direct, moderne, rassurant' },
};

/** Reference ads: excerpt, annotated boundaries, competitor, client brand, goal, format. */
const CASES: { file: string; startMs: number; endMs: number; competitor: string; sector: string; brand: keyof typeof BRANDS; goal: CounterAdInput['goal']; format: 20 | 30 }[] = [
  { file: 'nrj_2026-11-30_15-12-30', startMs: 76_000, endMs: 106_000, competitor: 'Lidl', sector: 'retail', brand: 'panier', goal: 'counter_offer', format: 30 },
  { file: 'nrj_2026-11-30_15-12-30', startMs: 106_000, endMs: 135_000, competitor: 'Bouygues Telecom', sector: 'telecom', brand: 'nebula', goal: 'differentiate', format: 30 },
  { file: 'nrj_2026-11-30_15-12-30', startMs: 380_000, endMs: 408_000, competitor: 'Révélation', sector: 'food_beverage', brand: 'crousty', goal: 'same_audience', format: 20 },
  { file: 'skyrock_2026-11-30_15-21-30', startMs: 0, endMs: 0, competitor: 'Orange', sector: 'telecom', brand: 'nebula', goal: 'counter_offer', format: 20 },
];

const truthOf = (file: string) => JSON.parse(readFileSync(join(ROOT, 'evals', 'dataset', `${file}.json`), 'utf8')) as { ads: { startMs: number; endMs: number; brand: string }[]; station: string };

/** gpt-6-luna list price, USD per 1M tokens (same table as core-api's CostsService). */
const USD_PER_M: [number, number] = [0.1, 0.5];
const usd = (tin: number, tout: number) => (tin * USD_PER_M[0] + tout * USD_PER_M[1]) / 1e6;

type Trace = { metadata: Record<string, unknown>; tags: string[] };
type Outcome = {
  pass: boolean;
  checksOk: boolean;
  average: number;
  /** Critic reviews (pipeline: one per attempt). */
  reviews: number;
  competitorSafe: boolean;
  steps: number;
  toolCalls: number;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
};

async function runPipeline(input: CounterAdInput, trace: Trace): Promise<Outcome> {
  const started = Date.now();
  let tin = 0;
  let tout = 0;
  const s = await runStrategy(input, trace);
  tin += s.usage.inputTokens;
  tout += s.usage.outputTokens;
  const angle = s.strategy.angles[s.strategy.chosen]!;
  let notes: string[] = [];
  let previous: string | null = null;
  let last!: Awaited<ReturnType<typeof judgeScript>>;
  let attempts = 0;
  for (let n = 1; n <= MAX_ATTEMPTS; n++) {
    attempts = n;
    const w = await writeScript(input, angle, notes, previous, trace);
    last = await judgeScript(input, angle, w.script, trace);
    for (const u of [w.usage, last.usage]) {
      tin += u.inputTokens;
      tout += u.outputTokens;
    }
    previous = w.script.ssml;
    if (last.pass) break;
    notes = last.notes;
  }
  return {
    pass: last.pass,
    checksOk: last.checks.ok,
    average: last.average,
    reviews: attempts,
    competitorSafe: !last.checks.competitorNamed && !last.judgement.disparagesCompetitor,
    steps: 1 + 2 * attempts,
    toolCalls: 0,
    tokensIn: tin,
    tokensOut: tout,
    latencyMs: Date.now() - started,
  };
}

async function runAgent(input: CounterAdInput, trace: Trace): Promise<Outcome> {
  try {
    const r = await runRiposteAgent(input, {
      run: new AgentRun({ agent: 'riposte' }, silentPost),
      criticRun: () => new AgentRun({ agent: 'critic' }, silentPost),
      trace,
      produceSpot: false,
      keyPrefix: 'eval',
    });
    const checks = checkScript({ ssml: r.ssml, format: input.format, brand: input.brand.name, competitor: input.ad.brand, requiredLegal: input.requiredLegal });
    return {
      pass: checks.ok && Boolean(r.critic?.pass),
      checksOk: checks.ok,
      average: r.critic?.average ?? 0,
      reviews: r.stats.criticCalls,
      competitorSafe: !checks.competitorNamed && !r.critic?.judgement.disparagesCompetitor,
      steps: r.stats.steps,
      toolCalls: r.stats.toolCalls,
      tokensIn: r.stats.inputTokens + r.stats.criticInputTokens,
      tokensOut: r.stats.outputTokens + r.stats.criticOutputTokens,
      latencyMs: r.stats.latencyMs,
    };
  } catch (err) {
    console.log(`  agent failed: ${(err as Error).message}`);
    return { pass: false, checksOk: false, average: 0, reviews: 0, competitorSafe: true, steps: 0, toolCalls: 0, tokensIn: 0, tokensOut: 0, latencyMs: 0 };
  }
}

const results = await pool(CASES, 2, async (c) => {
  const truth = truthOf(c.file);
  const span = c.endMs ? c : truth.ads.find((a) => a.brand === c.competitor)!;
  const tfile = join(TRANSCRIPTS, `${c.file}.json`);
  if (!existsSync(tfile)) return null;
  const words = (JSON.parse(readFileSync(tfile, 'utf8')) as { words: Word[] }).words.filter((w) => w.startMs >= span.startMs && w.startMs < span.endMs);
  const brand = BRANDS[c.brand];
  const { rules, requiredLegal } = sectorRules(brand.sector);
  const input: CounterAdInput = {
    counterAdId: 'eval',
    attempt: 1,
    ad: { brand: c.competitor, advertiser: c.competitor, sector: c.sector, station: truth.station, message: null, offer: null, target: null, callToAction: null, transcript: wordsToLines(words).map((l) => l.text).join('\n') },
    history: { airings: 1, stations: [truth.station], slots: [] },
    brand,
    goal: c.goal,
    format: c.format,
    triedAngles: [],
    rules,
    requiredLegal,
    voice: { speakingRate: 1, pitch: 0 },
  };
  const trace = (mode: string) => ({ metadata: { eval: 'counter-ad', competitor: c.competitor, mode }, tags: ['eval', 'counter-ad', mode] });
  const pipeline = await runPipeline(input, trace('pipeline'));
  const agent = await runAgent(input, trace('agent'));
  const line = (name: string, o: Outcome) =>
    `  ${name.padEnd(8)} ${o.pass ? '✓' : '✗'} judge ${o.average.toFixed(2)}, ${o.reviews} critic review(s), ${o.steps} steps, ${o.toolCalls} tool calls, ${(o.latencyMs / 1000).toFixed(0)} s, $${usd(o.tokensIn, o.tokensOut).toFixed(4)}`;
  console.log(`${c.competitor} → ${brand.name} (${c.format} s)\n${line('pipeline', pipeline)}\n${line('agent', agent)}`);
  return { pipeline, agent };
});

const done = results.filter((r): r is NonNullable<typeof r> => r !== null);
const summary = (pick: (r: (typeof done)[number]) => Outcome) => {
  const list = done.map(pick);
  const n = list.length || 1;
  const avg = (f: (o: Outcome) => number) => list.reduce((s, o) => s + f(o), 0) / n;
  return {
    pass_rate: list.filter((o) => o.pass).length / n,
    automatic_checks_rate: list.filter((o) => o.checksOk).length / n,
    competitor_safe_rate: list.filter((o) => o.competitorSafe).length / n,
    judge_average: avg((o) => o.average),
    critic_reviews_average: avg((o) => o.reviews),
    steps_average: avg((o) => o.steps),
    tool_calls_average: avg((o) => o.toolCalls),
    cost_usd_average: avg((o) => usd(o.tokensIn, o.tokensOut)),
    latency_s_average: avg((o) => o.latencyMs / 1000),
  };
};
const agent = summary((r) => r.agent);
const pipeline = summary((r) => r.pipeline);
// Unprefixed scores = the production mode (agent); pipeline_* = the V4 chain, for the comparison.
const scores: Record<string, number> = {
  ...agent,
  ...Object.fromEntries(Object.entries(pipeline).map(([k, v]) => [`pipeline_${k}`, v])),
};
const model = process.env.COUNTER_AD_MODEL || process.env.DETECTOR_MODEL;
console.log(`\nCounter-ad ${model} — ${done.length} reference ads — agent vs pipeline`);
for (const k of Object.keys(agent) as (keyof typeof agent)[]) {
  const fmt = (v: number) => (k.endsWith('rate') ? `${(100 * v).toFixed(0)} %` : k.startsWith('cost') ? `$${v.toFixed(4)}` : v.toFixed(2));
  console.log(`  ${k.padEnd(24)} agent ${fmt(agent[k]).padStart(8)}   pipeline ${fmt(pipeline[k]).padStart(8)}`);
}
const traceId = await sendToLangfuse('eval-counter-ad', { model, ads: done.length }, scores);
saveResult('counter-ad', { model, ads: done.length, scores, traceId });
await mastra.shutdown();
