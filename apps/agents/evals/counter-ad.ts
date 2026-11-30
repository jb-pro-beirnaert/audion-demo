// Counter-ad eval: on a set of reference ads of the test set, run strategist → copywriter ⇄
// critic (3 attempts max, as the workflow) and report the automatic checks and the LLM judge.
// No speech synthesis (no TTS cost); duration is checked by the workflow itself.
//
// Usage (from apps/agents): npm run eval:counter-ad
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { judgeScript, runStrategy, writeScript } from '../src/mastra/counter-ad/pipeline';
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

let tin = 0, tout = 0;
const results = await pool(CASES, 2, async (c) => {
  const truth = truthOf(c.file);
  const span = c.endMs ? c : truth.ads.find((a) => a.brand === c.competitor)!;
  const tfile = join(TRANSCRIPTS, `${c.file}.json`);
  if (!existsSync(tfile)) return null;
  const words = (JSON.parse(readFileSync(tfile, 'utf8')) as { words: Word[] }).words.filter((w) => w.startMs >= span.startMs && w.startMs < span.endMs);
  const brand = BRANDS[c.brand];
  const { rules, requiredLegal } = sectorRules(brand.sector);
  const input: CounterAdInput = {
    counterAdId: 'eval', attempt: 1,
    ad: { brand: c.competitor, advertiser: c.competitor, sector: c.sector, station: truth.station, message: null, offer: null, target: null, callToAction: null, transcript: wordsToLines(words).map((l) => l.text).join('\n') },
    history: { airings: 1, stations: [truth.station], slots: [] },
    brand, goal: c.goal, format: c.format, triedAngles: [], rules, requiredLegal, voice: { speakingRate: 1, pitch: 0 },
  };
  const trace = { metadata: { eval: 'counter-ad', competitor: c.competitor }, tags: ['eval', 'counter-ad'] };
  const s = await runStrategy(input, trace);
  const angle = s.strategy.angles[s.strategy.chosen]!;
  let notes: string[] = [];
  let previous: string | null = null;
  let last!: Awaited<ReturnType<typeof judgeScript>>;
  let attempts = 0;
  for (let n = 1; n <= MAX_ATTEMPTS; n++) {
    attempts = n;
    const w = await writeScript(input, angle, notes, previous, trace);
    last = await judgeScript(input, angle, w.script, trace);
    for (const u of [w.usage, last.usage]) { tin += u.inputTokens; tout += u.outputTokens; }
    previous = w.script.ssml;
    if (last.pass) break;
    notes = last.notes;
  }
  const ch = last.checks;
  console.log(`${last.pass ? '✓' : '✗'} ${c.competitor} → ${brand.name} (${c.format} s, ${attempts} attempt(s)) — angle "${angle.title}"; ${ch.words} words [${ch.wordRange.join('–')}], brand ×${ch.brandMentions}, legal ${ch.legalOk ? 'ok' : 'missing'}, competitor ${ch.competitorNamed ? 'NAMED' : 'not named'}, judge ${last.judgement.clarity}/${last.judgement.hook}/${last.judgement.angleConsistency}`);
  return { pass: last.pass, checksOk: ch.ok, average: last.average, attempts, competitorSafe: !ch.competitorNamed && !last.judgement.disparagesCompetitor };
});

const done = results.filter((r): r is NonNullable<typeof r> => r !== null);
const rate = (f: (r: (typeof done)[number]) => boolean) => (done.length ? done.filter(f).length / done.length : 0);
const scores = {
  pass_rate: rate((r) => r.pass),
  automatic_checks_rate: rate((r) => r.checksOk),
  competitor_safe_rate: rate((r) => r.competitorSafe),
  judge_average: done.reduce((s, r) => s + r.average, 0) / (done.length || 1),
  attempts_average: done.reduce((s, r) => s + r.attempts, 0) / (done.length || 1),
};
console.log(`\nCounter-ad ${process.env.COUNTER_AD_MODEL || process.env.DETECTOR_MODEL} — ${done.length} reference ads`);
for (const [k, v] of Object.entries(scores)) console.log(`  ${k.padEnd(22)} ${k.endsWith('rate') ? `${(100 * v).toFixed(0)} %` : v.toFixed(2)}`);
console.log(`  tokens                 ${tin} in + ${tout} out`);
const traceId = await sendToLangfuse('eval-counter-ad', { model: process.env.COUNTER_AD_MODEL || process.env.DETECTOR_MODEL, ads: done.length }, scores);
saveResult('counter-ad', { model: process.env.COUNTER_AD_MODEL || process.env.DETECTOR_MODEL, ads: done.length, scores, traceId });
await mastra.shutdown();
