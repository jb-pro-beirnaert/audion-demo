import { airingRecommendation, sectorRules } from './context.js';

describe('counter-ad context', () => {
  it('requires the health notice for food brands', () => {
    expect(sectorRules('fast_food').requiredLegal).toContain('mangerbouger.fr');
    expect(sectorRules('automotive').requiredLegal).toBeNull();
  });

  it('recommends the competitor stations and slots, busiest first', () => {
    // 07:10 and 07:40 Paris (UTC+1 in winter), and 18:05 Paris.
    const rec = airingRecommendation([
      { station: 'nrj', airedAt: new Date('2026-11-30T06:10:00Z') },
      { station: 'nrj', airedAt: new Date('2026-11-30T06:40:00Z') },
      { station: 'rtl', airedAt: new Date('2026-11-30T17:05:00Z') },
    ]);
    expect(rec.stations).toEqual([
      { station: 'nrj', count: 2 },
      { station: 'rtl', count: 1 },
    ]);
    expect(rec.slots[0]).toEqual({ slot: '07h–08h', count: 2 });
  });
});
