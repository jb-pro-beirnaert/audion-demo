import { ownedRange, planChunks, toAbsoluteWords, wordsToLines } from './timeline.js';

describe('planChunks', () => {
  it('cuts 30 s chunks every 28 s and stops at the end', () => {
    expect(planChunks(70_000)).toEqual([
      { index: 0, startMs: 0, durationMs: 30_000 },
      { index: 1, startMs: 28_000, durationMs: 30_000 },
      { index: 2, startMs: 56_000, durationMs: 14_000 },
    ]);
  });

  it('gives one chunk for short audio', () => {
    expect(planChunks(10_000)).toEqual([{ index: 0, startMs: 0, durationMs: 10_000 }]);
  });
});

describe('toAbsoluteWords', () => {
  const [c0, c1] = planChunks(58_000);

  it('cuts the 2 s overlap in its middle', () => {
    expect(ownedRange(c0!, false)).toEqual([0, 29_000]);
    expect(ownedRange(c1!, true)).toEqual([29_000, Number.POSITIVE_INFINITY]);
  });

  it('keeps each overlapping word once', () => {
    // "bonjour" at 28.5 s absolute and "Lidl" at 29.5 s are heard by both chunks.
    const fromC0 = toAbsoluteWords(c0!, false, [
      { word: 'bonjour', startMs: 28_500, endMs: 28_900 },
      { word: 'Lidl', startMs: 29_500, endMs: 29_900 },
    ]);
    const fromC1 = toAbsoluteWords(c1!, true, [
      { word: 'bonjour', startMs: 500, endMs: 900 },
      { word: 'Lidl', startMs: 1_500, endMs: 1_900 },
    ]);
    expect([...fromC0, ...fromC1].map((w) => [w.word, w.startMs])).toEqual([
      ['bonjour', 28_500],
      ['Lidl', 29_500],
    ]);
  });
});

describe('wordsToLines', () => {
  it('splits on sentence end and on pauses', () => {
    const lines = wordsToLines([
      { word: 'Chez', startMs: 0, endMs: 200 },
      { word: 'Lidl.', startMs: 200, endMs: 500 },
      { word: 'Offre', startMs: 600, endMs: 900 },
      { word: 'valable', startMs: 3_000, endMs: 3_400 },
    ]);
    expect(lines.map((l) => l.text)).toEqual(['Chez Lidl.', 'Offre', 'valable']);
  });
});
