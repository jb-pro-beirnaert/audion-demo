// Detection window (pure; also used by the detection eval in apps/agents).

/** The window restarts this long before the settled point, so ads are seen whole. */
export const LOOKBACK_MS = 25_000;
/** Upper bound of a window, in case the settled point stops moving. */
export const MAX_WINDOW_MS = 300_000;

/** From the settled point minus the lookback, or from the start of an open ad if earlier. */
export function windowStart(args: {
  settledMs: number;
  firstOpenAdStartMs: number | null;
  windowEndMs: number;
}): number {
  return Math.max(
    0,
    args.windowEndMs - MAX_WINDOW_MS,
    Math.min(args.settledMs - LOOKBACK_MS, args.firstOpenAdStartMs ?? Number.POSITIVE_INFINITY),
  );
}
