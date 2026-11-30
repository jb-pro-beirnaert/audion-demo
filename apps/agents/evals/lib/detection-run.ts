// Detection replay (shared by eval:detection and the Langfuse experiments): replays the
// annotated test set with cached transcripts exactly as core-api runs detection (30 s
// chunks, one pass per chunk, same window and ad update rules), then scores it.
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Agent } from '@mastra/core/agent';
import { detectAds } from '../../src/mastra/detection/detect';
// Pure modules shared with core-api, imported from source so both always agree.
import { applyDetections, type ExistingAd } from '../../../core-api/src/detection/ad-rules';
import { windowStart } from '../../../core-api/src/detection/window';
import { planChunks, toAbsoluteWords, wordsToLines, type Word } from '../../../core-api/src/processing/timeline';

export const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const DATASET = join(ROOT, 'evals', 'dataset');
export const TOL_MS = 2_000;

/** A detector variant (prompt and/or model); none = the production detector. */
export type Variant = { name: string; agent: Agent; model: string };

export type Truth = { audioFile: string; station: string; durationMs: number; ads: { startMs: number; endMs: number; brand: string }[] };
type Ad = ExistingAd & { confidence: number };

/** Simulates core-api on one file: words arrive chunk by chunk, one detection pass per chunk. */
async function replay(truth: Truth, words: Word[], variant?: Variant) {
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
      { metadata: { eval: 'detection', file: truth.audioFile, variant: variant?.name ?? 'baseline' }, tags: ['eval', 'ad-detection'] },
      variant ? { agent: variant.agent, model: variant.model } : undefined,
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
export function score(truth: Truth, found: Ad[]) {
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


export function loadTruths(): Truth[] {
  return readdirSync(DATASET).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(readFileSync(join(DATASET, f), 'utf8')) as Truth);
}

export type FileResult = { audioFile: string; annotated: number; detected: number; strict: number; loose: number; notes: string[]; tokens: { input: number; output: number } };

/** Runs one variant on every excerpt that has a cached transcript (transcripts/<provider>/). */
export async function runDetection(opts: { transcripts: 'voxtral' | 'groq'; variant?: Variant; log?: boolean }) {
  const dir = join(ROOT, 'evals', 'cache', 'transcripts', opts.transcripts);
  const files: FileResult[] = [];
  let audioMs = 0;
  for (const truth of loadTruths()) {
    const file = join(dir, basename(truth.audioFile).replace(/\.[^.]+$/, '.json'));
    if (!existsSync(file)) {
      if (opts.log) console.log(`- ${truth.audioFile}: no cached ${opts.transcripts} transcript (${file}), skipped`);
      continue;
    }
    const words = (JSON.parse(readFileSync(file, 'utf8')) as { words: Word[] }).words;
    const { ads, tokens } = await replay(truth, words, opts.variant);
    const s = score(truth, ads);
    audioMs += truth.durationMs;
    files.push({ audioFile: truth.audioFile, annotated: truth.ads.length, detected: ads.length, strict: s.strict, loose: s.loose, notes: s.notes, tokens });
    if (opts.log) {
      console.log(`- ${truth.audioFile}: ${truth.ads.length} annotated, ${ads.length} detected, ${s.strict} strict, ${s.loose} loose`);
      for (const n of s.notes) console.log(`    ${n}`);
    }
  }
  const sum = (k: 'annotated' | 'detected' | 'strict' | 'loose') => files.reduce((a, f) => a + f[k], 0);
  const pct = (n: number, d: number) => (d ? n / d : 0);
  return {
    files,
    audioMinutes: audioMs / 60000,
    tokens: { input: files.reduce((a, f) => a + f.tokens.input, 0), output: files.reduce((a, f) => a + f.tokens.output, 0) },
    scores: {
      strict_precision: pct(sum('strict'), sum('detected')),
      strict_recall: pct(sum('strict'), sum('annotated')),
      loose_precision: pct(sum('loose'), sum('detected')),
      loose_recall: pct(sum('loose'), sum('annotated')),
    },
    ads: sum('annotated'),
  };
}
