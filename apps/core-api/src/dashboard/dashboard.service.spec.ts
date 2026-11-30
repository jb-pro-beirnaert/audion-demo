import { shareOfVoice } from './dashboard.service.js';

describe('shareOfVoice', () => {
  it('sums airings and duration per brand, with shares inside the sector', () => {
    const sov = shareOfVoice([
      { brandId: 'l', brand: 'Lidl', sector: 'retail', durationMs: 30_000 },
      { brandId: 'l', brand: 'Lidl', sector: 'retail', durationMs: 30_000 },
      { brandId: 'e', brand: 'E.Leclerc', sector: 'retail', durationMs: 20_000 },
      { brandId: 'o', brand: 'Orange', sector: 'telecom', durationMs: 25_000 },
      { brandId: null, brand: null, sector: null, durationMs: 10_000 },
    ]);
    expect(sov[0]).toEqual({
      sector: 'retail',
      airings: 3,
      durationMs: 80_000,
      brands: [
        { brand: 'Lidl', airings: 2, durationMs: 60_000, share: 0.75 },
        { brand: 'E.Leclerc', airings: 1, durationMs: 20_000, share: 0.25 },
      ],
    });
    expect(sov[1]?.sector).toBe('telecom');
  });
});
