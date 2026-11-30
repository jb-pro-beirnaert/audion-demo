// Analyst eval: for every annotated ad of the test set (evals/dataset/), the analyst reads
// the cached Voxtral transcript between the annotated boundaries; we check the brand
// (normalised, one name containing the other: "Téléthon" ≈ "Téléthon (AFM-Téléthon)") and
// the sector. Known brands are not given, so every brand must be recognised from the text.
//
// Usage (from apps/agents): npm run eval:analyst
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { analyzeAd } from '../src/mastra/analysis/analyze';
import { mastra } from '../src/mastra/index';
import { wordsToLines, type Word } from '../../core-api/src/processing/timeline';
import { normalise, pool, sendToLangfuse } from './lib/langfuse';
import { saveResult } from './lib/results';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const DATASET = join(ROOT, 'evals', 'dataset');
const TRANSCRIPTS = join(ROOT, 'evals', 'cache', 'transcripts', 'voxtral');

type Truth = {
  audioFile: string;
  station: string;
  ads: { startMs: number; endMs: number; brand: string; sector: string; type: string }[];
};

const sameBrand = (a: string, b: string) => {
  const [x, y] = [normalise(a), normalise(b)];
  return x.length > 0 && y.length > 0 && (x.includes(y) || y.includes(x));
};

const cases = readdirSync(DATASET).filter((f) => f.endsWith('.json')).sort().flatMap((f) => {
  const truth = JSON.parse(readFileSync(join(DATASET, f), 'utf8')) as Truth;
  const file = join(TRANSCRIPTS, basename(truth.audioFile).replace(/\.[^.]+$/, '.json'));
  if (!existsSync(file)) {
    console.log(`- ${truth.audioFile}: no cached transcript, skipped`);
    return [];
  }
  const words = (JSON.parse(readFileSync(file, 'utf8')) as { words: Word[] }).words;
  return truth.ads.map((ad) => ({ truth, ad, words: words.filter((w) => w.startMs >= ad.startMs && w.startMs < ad.endMs) }));
});

let tin = 0, tout = 0;
const results = await pool(cases, 4, async ({ truth, ad, words }) => {
  const transcript = wordsToLines(words).map((l) => l.text).join('\n');
  const r = await analyzeAd(
    { adId: 'eval', sessionId: 'eval', station: truth.station, airedAt: null, durationS: (ad.endMs - ad.startMs) / 1000, transcript, knownBrands: [] },
    { metadata: { eval: 'analyst', file: truth.audioFile }, tags: ['eval', 'ad-analysis'] },
  );
  tin += r.usage.inputTokens;
  tout += r.usage.outputTokens;
  const brandOk = sameBrand(r.analysis.brand, ad.brand);
  const sectorOk = r.analysis.sector === ad.sector;
  const typeOk = r.analysis.type === ad.type;
  const mark = (ok: boolean) => (ok ? '✓' : '✗');
  console.log(`${mark(brandOk)}${mark(sectorOk)}${mark(typeOk)} ${truth.station} ${ad.brand} / ${ad.sector} / ${ad.type} → ${r.analysis.brand} / ${r.analysis.sector} / ${r.analysis.type}`);
  return { brandOk, sectorOk, typeOk };
});

const rate = (k: 'brandOk' | 'sectorOk' | 'typeOk') => (results.length ? results.filter((r) => r[k]).length / results.length : 0);
const scores = { brand_accuracy: rate('brandOk'), sector_accuracy: rate('sectorOk'), type_accuracy: rate('typeOk') };
console.log(`\nAnalyst ${process.env.ANALYST_MODEL || process.env.DETECTOR_MODEL} — ${results.length} ads`);
for (const [k, v] of Object.entries(scores)) console.log(`  ${k.padEnd(16)} ${(100 * v).toFixed(0)} %`);
console.log(`  tokens           ${tin} in + ${tout} out`);
const traceId = await sendToLangfuse('eval-analyst', { model: process.env.ANALYST_MODEL || process.env.DETECTOR_MODEL, ads: results.length }, scores);
saveResult('analyst', { model: process.env.ANALYST_MODEL || process.env.DETECTOR_MODEL, ads: results.length, scores, traceId });
await mastra.shutdown();
