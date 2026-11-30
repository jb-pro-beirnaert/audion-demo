// Continuity of a station's transcript (pure, unit-tested).
// Workers transcribe chunks in any order; detection only reads up to the end of the
// continuous prefix of finished chunks (transcribed, ignored as music, or failed).

import { ownedRange } from '../processing/timeline.js';

export type ChunkProgress = {
  index: number;
  startMs: number;
  endMs: number;
  done: boolean;
  last: boolean;
};

export function continuity(chunks: ChunkProgress[]): {
  continuousMs: number;
  transcriptionDone: boolean;
} {
  const byIndex = new Map(chunks.map((c) => [c.index, c]));
  let k = -1;
  while (byIndex.get(k + 1)?.done) k++;
  if (k < 0) return { continuousMs: 0, transcriptionDone: false };
  const c = byIndex.get(k)!;
  if (c.last) return { continuousMs: c.endMs, transcriptionDone: true };
  const [, to] = ownedRange({ index: c.index, startMs: c.startMs, durationMs: c.endMs - c.startMs }, false);
  return { continuousMs: to, transcriptionDone: false };
}
