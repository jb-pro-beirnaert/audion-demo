// Chromaprint fingerprint matching (pure, unit-tested; V7).
// A raw Chromaprint fingerprint is one 32-bit integer per ~0.124 s of audio. Two recordings
// of the same audio have nearly identical integers at the right alignment: we slide one over
// the other and measure the bit error rate (BER) of the overlap.

/** Duration of one fingerprint item (Chromaprint: 4096-sample frames, 1/3 step, 11025 Hz). */
export const ITEM_MS = (4096 / 3 / 11025) * 1000; // ≈ 123.8 ms

/** Below this bit error rate, two overlapping fingerprints are the same audio. */
export const MATCH_BER = 0.2;

const popcount = (x: number) => {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};

/** Bit error rate of `needle` placed at `offset` items into `haystack` (overlap only). */
export function berAt(haystack: number[], needle: number[], offset: number) {
  const from = Math.max(0, offset);
  const to = Math.min(haystack.length, offset + needle.length);
  if (to <= from) return { ber: 1, overlap: 0 };
  let bits = 0;
  for (let i = from; i < to; i++) bits += popcount((haystack[i]! ^ needle[i - offset]!) >>> 0);
  return { ber: bits / ((to - from) * 32), overlap: to - from };
}

export type Match = {
  /** Where the needle starts, in items from the start of the haystack (can be negative). */
  offset: number;
  ber: number;
  overlap: number;
};

/**
 * Best alignment of `needle` (e.g. a known spot) inside `haystack` (e.g. a 30 s chunk), with
 * at least `minOverlap` items in common. Null when nothing is below MATCH_BER.
 */
export function bestMatch(haystack: number[], needle: number[], minOverlap: number): Match | null {
  let best: Match | null = null;
  for (let offset = minOverlap - needle.length; offset <= haystack.length - minOverlap; offset++) {
    const { ber, overlap } = berAt(haystack, needle, offset);
    if (overlap >= minOverlap && ber < MATCH_BER && (!best || ber < best.ber)) best = { offset, ber, overlap };
  }
  return best;
}

export const msToItems = (ms: number) => Math.round(ms / ITEM_MS);
export const itemsToMs = (items: number) => Math.round(items * ITEM_MS);

/**
 * Best common stretch of `win` items between two fingerprints, whatever surrounds it (V7
 * jingles: the few seconds of jingle inside two 10 s windows taken before two ad breaks).
 * Returns where it starts in `a`, the offset of `b` relative to `a`, and its bit error rate.
 */
export function bestCommonWindow(a: number[], b: number[], win: number) {
  let best: { startA: number; offset: number; ber: number } | null = null;
  for (let offset = win - b.length; offset <= a.length - win; offset++) {
    const from = Math.max(0, offset);
    const to = Math.min(a.length, offset + b.length);
    if (to - from < win) continue;
    // Rolling sum of differing bits over a window of `win` items.
    const bits: number[] = [];
    for (let i = from; i < to; i++) bits.push(popcount((a[i]! ^ b[i - offset]!) >>> 0));
    let sum = bits.slice(0, win).reduce((s, x) => s + x, 0);
    for (let k = 0; ; k++) {
      const ber = sum / (win * 32);
      if (ber < MATCH_BER && (!best || ber < best.ber)) best = { startA: from + k, offset, ber };
      if (k + win >= bits.length) break;
      sum += bits[k + win]! - bits[k]!;
    }
  }
  return best;
}
