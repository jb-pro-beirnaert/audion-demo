// Pure time arithmetic for chunking and transcript assembly (no I/O, unit-tested).

export const CHUNK_MS = 30_000;
export const OVERLAP_MS = 2_000;
export const STRIDE_MS = CHUNK_MS - OVERLAP_MS;

export type Chunk = { index: number; startMs: number; durationMs: number };
export type Word = { word: string; startMs: number; endMs: number };

/** 30 s chunks with a 2 s overlap covering [0, durationMs). */
export function planChunks(durationMs: number): Chunk[] {
  const chunks: Chunk[] = [];
  for (let i = 0, start = 0; start < durationMs; i++, start += STRIDE_MS) {
    chunks.push({
      index: i,
      startMs: start,
      durationMs: Math.min(CHUNK_MS, durationMs - start),
    });
    if (start + CHUNK_MS >= durationMs) break;
  }
  return chunks;
}

/**
 * Part of the absolute timeline a chunk owns: overlaps are cut in the middle of the
 * 2 s, so every instant belongs to exactly one chunk and duplicates disappear.
 */
export function ownedRange(chunk: Chunk, isLast: boolean): [number, number] {
  const from = chunk.index === 0 ? 0 : chunk.startMs + OVERLAP_MS / 2;
  const to = isLast ? Number.POSITIVE_INFINITY : chunk.startMs + STRIDE_MS + OVERLAP_MS / 2;
  return [from, to];
}

/** Converts a chunk's words to absolute time and keeps those whose start the chunk owns. */
export function toAbsoluteWords(chunk: Chunk, isLast: boolean, words: Word[]): Word[] {
  const [from, to] = ownedRange(chunk, isLast);
  return words
    .map((w) => ({
      word: w.word,
      startMs: w.startMs + chunk.startMs,
      endMs: w.endMs + chunk.startMs,
    }))
    .filter((w) => w.startMs >= from && w.startMs < to);
}

export type Line = { startMs: number; endMs: number; text: string };

/** Groups words into readable lines: split after . ? ! or on a pause longer than 1 s. */
export function wordsToLines(words: Word[]): Line[] {
  const lines: Line[] = [];
  for (const w of words) {
    const cur = lines.at(-1);
    if (!cur || /[.?!]$/.test(cur.text) || w.startMs - cur.endMs > 1000) {
      lines.push({ startMs: w.startMs, endMs: w.endMs, text: w.word });
    } else {
      cur.text += ` ${w.word}`;
      cur.endMs = w.endMs;
    }
  }
  return lines;
}
