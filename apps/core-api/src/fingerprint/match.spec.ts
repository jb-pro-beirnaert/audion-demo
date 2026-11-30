import { bestMatch, berAt, ITEM_MS } from './match.js';

// Deterministic pseudo-random 32-bit integers.
function noise(n: number, seed: number) {
  let x = seed >>> 0;
  return Array.from({ length: n }, () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return x | 0;
  });
}

describe('fingerprint matching', () => {
  const spot = noise(160, 7); // ~20 s spot
  // A 30 s chunk: 60 items of other audio, then the whole spot, then other audio.
  const chunk = [...noise(60, 1), ...spot, ...noise(22, 2)];

  it('has an item of ~124 ms', () => {
    expect(ITEM_MS).toBeCloseTo(123.8, 1);
  });

  it('finds a spot inside a chunk at the right offset', () => {
    const m = bestMatch(chunk, spot, 60);
    expect(m?.offset).toBe(60);
    expect(m?.ber).toBe(0);
  });

  it('tolerates noisy items (a few flipped bits)', () => {
    const noisy = chunk.map((v, i) => (i % 3 === 0 ? v ^ 0b1011 : v));
    expect(bestMatch(noisy, spot, 60)?.offset).toBe(60);
  });

  it('matches a spot cut by the chunk start (negative offset)', () => {
    const tail = [...spot.slice(50), ...noise(130, 3)];
    expect(bestMatch(tail, spot, 60)?.offset).toBe(-50);
  });

  it('rejects unrelated audio', () => {
    expect(bestMatch(noise(240, 9), spot, 60)).toBeNull();
    expect(berAt(noise(100, 4), noise(100, 5), 0).ber).toBeGreaterThan(0.4);
  });
});
