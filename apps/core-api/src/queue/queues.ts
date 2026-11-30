// BullMQ queues (Redis). Producers live in the API, processors in the worker (src/worker.ts).

/** One job per speech chunk: download from Garage, transcribe (or read the cache), store words. */
export const TRANSCRIPTION_QUEUE = 'transcription';
export type TranscriptionJob = { chunkId: string; sessionId: string };

/** Delayed "try a detection pass now" ticks, used when passes are batched (x50, x100, uploads). */
export const DETECTION_TICK_QUEUE = 'detection-ticks';
export type DetectionTickJob = { sessionId: string; station: string };

const int = (v: string | undefined, def: number) => (v && Number.isFinite(Number(v)) ? Number(v) : def);

/** Read at import time: BullMQ processor options are static. */
export const TRANSCRIPTION_CONCURRENCY = int(process.env.TRANSCRIPTION_CONCURRENCY, 4);
/** Rate limit towards the transcription API, shared by every worker (Redis-based). */
export const TRANSCRIPTION_RATE_PER_SECOND = int(process.env.TRANSCRIPTION_RATE_PER_SECOND, 3);

/** V7: fingerprint jobs (worker, needs fpcalc): "spot" after an analysis, "jingle" after an ad closes,
 * "scan-jingles" for music chunks (not transcribed, but a jingle can sit in them). */
export const FINGERPRINT_QUEUE = 'fingerprints';
export type FingerprintJob = { adId: string; chunkId?: string };
