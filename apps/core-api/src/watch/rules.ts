import { brandKey } from '../analysis/brand-match.js';

// Watch agent guardrails (specs/v9), pure and unit-tested: decided by code before (and
// after) the agent, whatever the agent would say.

export type Watchlist = { sectors: string[]; brands: string[]; default?: boolean };

/** Minimum air time between two ripostes to the same competitor. */
export const SAME_COMPETITOR_GAP_MS = 30 * 60_000;

export function watchlistOf(profile: unknown): Watchlist | null {
  const w = (profile as { watch?: Partial<Watchlist> } | null)?.watch;
  if (!w) return null;
  return { sectors: w.sectors ?? [], brands: w.brands ?? [], default: w.default === true };
}

/** A competitor is watched when its brand is listed, or its sector is. */
export function isWatched(w: Watchlist, ad: { brand: string; sector: string | null }) {
  const key = brandKey(ad.brand);
  return w.brands.some((b) => brandKey(b) === key) || (ad.sector !== null && w.sectors.includes(ad.sector));
}

/** Paris day of an air time, e.g. "2026-11-30". */
export const parisDay = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(d);

export type PastRiposte = { competitor: string; airedAt: Date | null };

/**
 * Code decision before the agent: null when the agent may decide, else the rule that decides.
 * Order: budget of the day, then same competitor answered less than 30 min of air time ago.
 * (One decision at a time per session is a queue in WatchService, not a decision.)
 */
export function ruleDecision(a: {
  competitor: string;
  airedAt: Date;
  ripostes: PastRiposte[];
  dailyBudget: number;
}): { decision: 'skip'; justification: string } | null {
  const day = parisDay(a.airedAt);
  const today = a.ripostes.filter((r) => r.airedAt && parisDay(r.airedAt) === day);
  if (today.length >= a.dailyBudget) {
    return { decision: 'skip', justification: `Budget du jour épuisé : ${today.length}/${a.dailyBudget} ripostes.` };
  }
  const key = brandKey(a.competitor);
  const recent = a.ripostes
    .filter((r) => r.airedAt && brandKey(r.competitor) === key)
    .map((r) => Math.abs(a.airedAt.getTime() - r.airedAt!.getTime()))
    .filter((gap) => gap < SAME_COMPETITOR_GAP_MS)
    .sort((x, y) => x - y)[0];
  if (recent !== undefined) {
    return { decision: 'skip', justification: `Déjà répondu à ${a.competitor} il y a ${Math.round(recent / 60_000)} min d’antenne (30 min minimum).` };
  }
  return null;
}
