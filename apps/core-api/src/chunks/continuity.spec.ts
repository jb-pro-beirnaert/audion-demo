import { continuity, type ChunkProgress } from './continuity.js';

const c = (index: number, done: boolean, last = false): ChunkProgress => ({
  index,
  startMs: index * 28_000,
  endMs: index * 28_000 + 30_000,
  done,
  last,
});

describe('continuity', () => {
  it('is zero until the first chunk is done', () => {
    expect(continuity([c(0, false), c(1, true)])).toEqual({ continuousMs: 0, transcriptionDone: false });
  });

  it('stops at the first gap, at the middle of the overlap', () => {
    // Chunk 2 finished before chunk 1: only chunk 0 counts.
    expect(continuity([c(0, true), c(1, false), c(2, true)]).continuousMs).toBe(29_000);
    expect(continuity([c(0, true), c(1, true), c(2, true)]).continuousMs).toBe(85_000);
  });

  it('reaches the end of the audio with the last chunk', () => {
    expect(continuity([c(0, true), c(1, true, true)])).toEqual({
      continuousMs: 58_000,
      transcriptionDone: true,
    });
  });
});
