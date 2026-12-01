import { describe, expect, it } from 'vitest';
import { isWatched, ruleDecision, watchlistOf } from './rules.js';

const at = (hhmm: string) => new Date(`2026-11-30T${hhmm}:00+01:00`);
const watch = { sectors: ['retail'], brands: ['Carrefour', 'E.Leclerc'] };

describe('watch rules', () => {
  it('reads the watchlist from a brand profile', () => {
    expect(watchlistOf({ positioning: 'x', watch: { sectors: ['retail'] } })).toEqual({ sectors: ['retail'], brands: [], default: false });
    expect(watchlistOf({ positioning: 'x' })).toBeNull();
  });

  it('watches listed brands (any spelling) and listed sectors', () => {
    expect(isWatched(watch, { brand: 'Leclerc', sector: null })).toBe(false);
    expect(isWatched(watch, { brand: 'E. Leclerc', sector: null })).toBe(true);
    expect(isWatched(watch, { brand: 'Lidl', sector: 'retail' })).toBe(true);
    expect(isWatched(watch, { brand: 'Orange', sector: 'telecom' })).toBe(false);
  });

  it('lets the agent decide when no rule applies', () => {
    expect(ruleDecision({ competitor: 'Carrefour', airedAt: at('11:00'), ripostes: [], dailyBudget: 5 })).toBeNull();
  });

  it('skips once the budget of the day is spent', () => {
    const ripostes = ['Lidl', 'Intermarché', 'Cdiscount'].map((competitor, i) => ({ competitor, airedAt: at(`0${7 + i}:00`) }));
    expect(ruleDecision({ competitor: 'Carrefour', airedAt: at('11:00'), ripostes, dailyBudget: 3 })?.justification).toMatch(/3\/3/);
    // Ripostes of another day do not count.
    const yesterday = ripostes.map((r) => ({ ...r, airedAt: new Date(r.airedAt.getTime() - 86_400_000) }));
    expect(ruleDecision({ competitor: 'Carrefour', airedAt: at('11:00'), ripostes: yesterday, dailyBudget: 3 })).toBeNull();
  });

  it('never answers the same competitor twice within 30 min of air time', () => {
    const ripostes = [{ competitor: 'Carrefour', airedAt: at('10:48') }];
    expect(ruleDecision({ competitor: 'carrefour', airedAt: at('11:00'), ripostes, dailyBudget: 5 })).toMatchObject({ decision: 'skip' });
    expect(ruleDecision({ competitor: 'Carrefour', airedAt: at('11:31'), ripostes, dailyBudget: 5 })).toBeNull();
    expect(ruleDecision({ competitor: 'Lidl', airedAt: at('11:00'), ripostes, dailyBudget: 5 })).toBeNull();
  });
});
