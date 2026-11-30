// Ad update rules (specs/v1-mvp.md): pure function, unit-tested.
// 1. An ad is identified by its station and its absolute time interval.
// 2. A detection overlapping an existing ad updates it.
// 3. An ad without an end stays open; it is completed on the next pass.
// 4. Ads ending before the settled point are final and no longer change.

export type ExistingAd = { id: string; startMs: number; endMs: number; status: 'open' | 'closed' };
export type DetectedAd = {
  startMs: number;
  /** null: the end is not in the window yet. */
  endMs: number | null;
  confidence: number;
  cues: string[];
};
export type AdChange =
  | { kind: 'create'; data: Omit<ExistingAd, 'id'> & Pick<DetectedAd, 'confidence' | 'cues'> }
  | {
      kind: 'update';
      id: string;
      data: Omit<ExistingAd, 'id'> & Pick<DetectedAd, 'confidence' | 'cues'>;
    };

/** Two boundaries closer than this are the same instant (transcript timing noise). */
export const SAME_TIME_MS = 2_000;

const overlap = (a0: number, a1: number, b0: number, b1: number) =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** Same ad when the starts coincide, or when they overlap by half of the shorter one. */
function sameAd(d0: number, d1: number, e: ExistingAd) {
  if (Math.abs(d0 - e.startMs) <= SAME_TIME_MS) return true;
  const shorter = Math.min(d1 - d0, e.endMs - e.startMs);
  return shorter > 0 && overlap(d0, d1, e.startMs, e.endMs) >= shorter / 2;
}

export function applyDetections(args: {
  existing: ExistingAd[];
  detected: DetectedAd[];
  windowStartMs: number;
  windowEndMs: number;
  /** Settled point before this pass: ads ending before it are frozen. */
  settledMs: number;
}): AdChange[] {
  const { existing, windowStartMs, windowEndMs, settledMs } = args;
  const used = new Set<string>();
  const changes: AdChange[] = [];

  const detected = [...args.detected]
    .filter((d) => d.endMs === null || d.endMs > d.startMs)
    .sort((a, b) => a.startMs - b.startMs);

  for (const d of detected) {
    const d0 = d.startMs;
    const d1 = d.endMs ?? windowEndMs;
    const match = existing
      .filter((e) => !used.has(e.id) && sameAd(d0, d1, e))
      .sort(
        (a, b) => overlap(d0, d1, b.startMs, b.endMs) - overlap(d0, d1, a.startMs, a.endMs),
      )[0];

    if (match) {
      used.add(match.id);
      const frozen = match.status === 'closed' && match.endMs <= settledMs;
      if (frozen) continue;
      // A start at the very beginning of the window is a truncation, not the real start.
      const truncated = d0 <= windowStartMs + SAME_TIME_MS / 2;
      changes.push({
        kind: 'update',
        id: match.id,
        data: {
          startMs: truncated ? Math.min(match.startMs, d0) : d0,
          endMs: d.endMs ?? Math.max(match.endMs, windowEndMs),
          status: d.endMs === null ? 'open' : 'closed',
          confidence: d.confidence,
          cues: d.cues,
        },
      });
    } else {
      changes.push({
        kind: 'create',
        data: {
          startMs: d0,
          endMs: d1,
          status: d.endMs === null ? 'open' : 'closed',
          confidence: d.confidence,
          cues: d.cues,
        },
      });
    }
  }
  return changes;
}
