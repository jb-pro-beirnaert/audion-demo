// Detection eval: replays the annotated test set (evals/dataset/) with cached Voxtral
// transcripts, exactly as core-api runs detection (30 s chunks, one pass per chunk, same
// window and ad update rules), then prints precision and recall and sends them to Langfuse.
//
// Usage (from apps/agents): npm run eval:detection
// Transcripts: evals/cache/transcripts/voxtral/<excerpt>.json (git-ignored; V0 format).
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { mastra } from '../src/mastra/index';
import { detectAds } from '../src/mastra/detection/detect';
// Pure modules shared with core-api, imported from source so both always agree.
import { applyDetections, type ExistingAd } from '../../core-api/src/detection/ad-rules';
import { windowStart } from '../../core-api/src/detection/window';
import { planChunks, toAbsoluteWords, wordsToLines, type Word } from '../../core-api/src/processing/timeline';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const DATASET = join(ROOT, 'evals', 'dataset');
const TRANSCRIPTS = join(ROOT, 'evals', 'cache', 'transcripts', 'voxtral');
const TOL_MS = 2_000;

type Truth = { audioFile: string; station: string; durationMs: number; ads: { startMs: number; endMs: number; brand: string }[] };
type Ad = ExistingAd & { confidence: number };

/** Simulates core-api on one file: words arrive chunk by chunk, one detection pass per chunk. */
async function replay(truth: Truth, words: Word[]) {
  const chunks = planChunks(truth.durationMs);
  const ads: Ad[] = [];
  let settledMs = 0;
  let known: Word[] = [];
  let tokens = { input: 0, output: 0 };
  for (const chunk of chunks) {
    const isLast = chunk.index === chunks.length - 1;
    // Same split as core-api: the chunk's words in chunk time, then back to absolute time.
    const inChunk = words
      .filter((w) => w.startMs >= chunk.startMs && w.startMs < chunk.startMs + chunk.durationMs)
      .map((w) => ({ ...w, startMs: w.startMs - chunk.startMs, endMs: w.endMs - chunk.startMs }));
    known = [...known, ...toAbsoluteWords(chunk, isLast, inChunk)];
    if (known.length === 0) continue;

    const windowEndMs = known.at(-1)!.endMs;
    const firstOpen = ads.filter((a) => a.status === 'open').sort((a, b) => a.startMs - b.startMs)[0];
    const windowStartMs = windowStart({ settledMs, firstOpenAdStartMs: firstOpen?.startMs ?? null, windowEndMs });
    const lines = wordsToLines(known.filter((w) => w.startMs >= windowStartMs));
    const r = await detectAds(
      { windowStartMs, windowEndMs, final: isLast, lines: lines.map((l) => ({ startMs: l.startMs, text: l.text })) },
      { metadata: { eval: 'detection', file: truth.audioFile }, tags: ['eval', 'ad-detection'] },
    );
    tokens = { input: tokens.input + r.usage.inputTokens, output: tokens.output + r.usage.outputTokens };

    const existing = ads.filter((a) => a.endMs >= windowStartMs && a.startMs <= windowEndMs);
    for (const c of applyDetections({ existing, detected: r.ads, windowStartMs, windowEndMs, settledMs })) {
      if (c.kind === 'create') ads.push({ id: randomUUID(), ...c.data });
      else Object.assign(ads.find((a) => a.id === c.id)!, c.data);
    }
    settledMs = Math.max(settledMs, Math.min(r.settledMs, windowEndMs));
  }
  for (const a of ads) a.status = 'closed';
  return { ads: ads.sort((a, b) => a.startMs - b.startMs), tokens };
}

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}`;

/** Strict: start and end within 2 s (spec criterion). Loose: overlaps half of the annotated ad. */
function score(truth: Truth, found: Ad[]) {
  const used = new Set<number>();
  let strict = 0;
  let loose = 0;
  const notes: string[] = [];
  for (const t of truth.ads) {
    let best = -1;
    let bestOv = 0;
    found.forEach((f, i) => {
      const ov = overlap(t.startMs, t.endMs, f.startMs, f.endMs);
      if (!used.has(i) && ov > bestOv) [best, bestOv] = [i, ov];
    });
    if (best < 0 || bestOv < (t.endMs - t.startMs) / 2) {
      notes.push(`missed ${t.brand} ${fmt(t.startMs)}–${fmt(t.endMs)}`);
      continue;
    }
    used.add(best);
    loose++;
    const f = found[best]!;
    if (Math.abs(f.startMs - t.startMs) <= TOL_MS && Math.abs(f.endMs - t.endMs) <= TOL_MS) strict++;
    else notes.push(`boundaries ${t.brand}: ${fmt(f.startMs)}–${fmt(f.endMs)} vs ${fmt(t.startMs)}–${fmt(t.endMs)}`);
  }
  found.forEach((f, i) => {
    if (!used.has(i)) notes.push(`false ad ${fmt(f.startMs)}–${fmt(f.endMs)} (${f.confidence})`);
  });
  return { strict, loose, notes };
}

/** Sends the run to Langfuse as a trace carrying the scores (skipped without keys). */
async function sendToLangfuse(name: string, metadata: Record<string, unknown>, scores: Record<string, number>) {
  const { LANGFUSE_PUBLIC_KEY: pk, LANGFUSE_SECRET_KEY: sk } = process.env;
  if (!pk || !sk) return console.log('Langfuse keys not set: results not sent.');
  const base = process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com';
  const traceId = randomUUID();
  const now = new Date().toISOString();
  const batch = [
    { id: randomUUID(), timestamp: now, type: 'trace-create', body: { id: traceId, name, metadata, tags: ['eval'] } },
    ...Object.entries(scores).map(([k, value]) => ({
      id: randomUUID(), timestamp: now, type: 'score-create', body: { id: randomUUID(), traceId, name: k, value },
    })),
  ];
  const res = await fetch(`${base}/api/public/ingestion`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${pk}:${sk}`).toString('base64')}` },
    body: JSON.stringify({ batch }),
  });
  console.log(res.ok ? `Sent to Langfuse (trace ${traceId}).` : `Langfuse HTTP ${res.status}: ${await res.text()}`);
}

const truths = readdirSync(DATASET).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(readFileSync(join(DATASET, f), 'utf8')) as Truth);

let truthN = 0, foundN = 0, strict = 0, loose = 0, audioMs = 0, tin = 0, tout = 0;
for (const truth of truths) {
  const file = join(TRANSCRIPTS, basename(truth.audioFile).replace(/\.[^.]+$/, '.json'));
  if (!existsSync(file)) {
    console.log(`- ${truth.audioFile}: no cached transcript (${file}), skipped`);
    continue;
  }
  const words = (JSON.parse(readFileSync(file, 'utf8')) as { words: Word[] }).words;
  const { ads, tokens } = await replay(truth, words);
  const s = score(truth, ads);
  truthN += truth.ads.length; foundN += ads.length; strict += s.strict; loose += s.loose;
  audioMs += truth.durationMs; tin += tokens.input; tout += tokens.output;
  console.log(`- ${truth.audioFile}: ${truth.ads.length} annotated, ${ads.length} detected, ${s.strict} strict, ${s.loose} loose`);
  for (const n of s.notes) console.log(`    ${n}`);
}

const pct = (n: number, d: number) => (d ? n / d : 0);
const scores = {
  strict_precision: pct(strict, foundN),
  strict_recall: pct(strict, truthN),
  loose_precision: pct(loose, foundN),
  loose_recall: pct(loose, truthN),
};
console.log(`\nDetector ${process.env.DETECTOR_MODEL} — ${truthN} ads, ${(audioMs / 60000).toFixed(1)} min, tolerance ${TOL_MS / 1000} s`);
for (const [k, v] of Object.entries(scores)) console.log(`  ${k.padEnd(17)} ${(100 * v).toFixed(0)} %`);
console.log(`  tokens            ${tin} in + ${tout} out`);
await sendToLangfuse('eval-detection', { model: process.env.DETECTOR_MODEL, ads: truthN, audioMinutes: audioMs / 60000, inputTokens: tin, outputTokens: tout }, scores);
await mastra.shutdown();
