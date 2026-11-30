import { applyDetections, type ExistingAd } from './ad-rules.js';

const d = (startMs: number, endMs: number | null) => ({
  startMs,
  endMs,
  confidence: 0.9,
  cues: ['Offre soumise à conditions'],
});

describe('applyDetections', () => {
  it('creates an open ad when its end is not seen yet', () => {
    const changes = applyDetections({
      existing: [],
      detected: [d(50_000, null)],
      windowStartMs: 0,
      windowEndMs: 60_000,
      settledMs: 0,
    });
    expect(changes).toEqual([
      expect.objectContaining({
        kind: 'create',
        data: expect.objectContaining({ startMs: 50_000, endMs: 60_000, status: 'open' }),
      }),
    ]);
  });

  it('completes an open ad spanning two chunks instead of duplicating it', () => {
    const existing: ExistingAd[] = [{ id: 'a', startMs: 50_000, endMs: 60_000, status: 'open' }];
    const changes = applyDetections({
      existing,
      detected: [d(50_500, 78_000)],
      windowStartMs: 45_000,
      windowEndMs: 88_000,
      settledMs: 30_000,
    });
    expect(changes).toEqual([
      {
        kind: 'update',
        id: 'a',
        data: expect.objectContaining({ startMs: 50_500, endMs: 78_000, status: 'closed' }),
      },
    ]);
  });

  it('keeps the known start when the window truncates the ad', () => {
    const existing: ExistingAd[] = [{ id: 'a', startMs: 40_000, endMs: 60_000, status: 'open' }];
    const [change] = applyDetections({
      existing,
      detected: [d(45_000, 70_000)],
      windowStartMs: 45_000,
      windowEndMs: 90_000,
      settledMs: 30_000,
    });
    expect(change).toMatchObject({ kind: 'update', data: { startMs: 40_000, endMs: 70_000 } });
  });

  it('does not merge two consecutive ads of an ad break', () => {
    const existing: ExistingAd[] = [{ id: 'a', startMs: 76_000, endMs: 106_000, status: 'closed' }];
    const changes = applyDetections({
      existing,
      detected: [d(106_000, 135_000)],
      windowStartMs: 80_000,
      windowEndMs: 140_000,
      settledMs: 60_000,
    });
    expect(changes).toEqual([expect.objectContaining({ kind: 'create' })]);
  });

  it('leaves ads before the settled point untouched', () => {
    const existing: ExistingAd[] = [{ id: 'a', startMs: 10_000, endMs: 40_000, status: 'closed' }];
    const changes = applyDetections({
      existing,
      detected: [d(12_000, 41_000)],
      windowStartMs: 20_000,
      windowEndMs: 90_000,
      settledMs: 50_000,
    });
    expect(changes).toEqual([]);
  });
});
