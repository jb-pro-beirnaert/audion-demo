import { parseParis, parisTime } from './read.service.js';

describe('read API dates', () => {
  it('reads dates without offset as Paris time', () => {
    expect(parseParis('2026-11-30T07:00')?.toISOString()).toBe('2026-11-30T06:00:00.000Z');
    expect(parseParis('2026-07-01')?.toISOString()).toBe('2026-06-30T22:00:00.000Z');
    expect(parseParis('2026-11-30T07:00:00Z')?.toISOString()).toBe('2026-11-30T07:00:00.000Z');
  });

  it('prints air times in Paris time', () => {
    expect(parisTime(new Date('2026-11-30T14:12:30Z'))).toBe('2026-11-30 15:12');
  });
});
