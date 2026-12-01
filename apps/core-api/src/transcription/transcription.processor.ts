import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { chunkView } from '../chunks/chunks.service.js';
import { CostsService } from '../costs/costs.service.js';
import { DetectionService } from '../detection/detection.service.js';
import { EventsService } from '../events/events.service.js';
import { FingerprintService } from '../fingerprint/fingerprint.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toAbsoluteWords, type Word } from '../processing/timeline.js';
import {
  TRANSCRIPTION_CONCURRENCY,
  TRANSCRIPTION_QUEUE,
  TRANSCRIPTION_RATE_PER_SECOND,
  type TranscriptionJob,
} from '../queue/queues.js';
import { Buckets, StorageService } from '../storage/storage.service.js';
import { TRANSCRIPTION_PROVIDER, type TranscriptionProvider } from './transcription.types.js';

/**
 * Worker side of the transcription queue: downloads the chunk from Garage, reads the
 * transcription cache (keyed by audio hash) or calls the provider, stores the words in
 * absolute time (overlap duplicates removed), then lets detection move on.
 */
@Processor(TRANSCRIPTION_QUEUE, {
  concurrency: TRANSCRIPTION_CONCURRENCY,
  limiter: { max: TRANSCRIPTION_RATE_PER_SECOND, duration: 1000 },
})
export class TranscriptionProcessor extends WorkerHost {
  private readonly logger = new Logger(TranscriptionProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly costs: CostsService,
    private readonly events: EventsService,
    private readonly detection: DetectionService,
    private readonly fingerprints: FingerprintService,
    @Inject(TRANSCRIPTION_PROVIDER) private readonly transcriber: TranscriptionProvider,
  ) {
    super();
  }

  async process(job: Job<TranscriptionJob>) {
    const chunk = await this.prisma.audioChunk.findUnique({ where: { id: BigInt(job.data.chunkId) } });
    if (!chunk || chunk.status !== 'pending' || !chunk.key) return; // reset, or already done

    const audio = await this.storage.getBuffer(Buckets.chunks, chunk.key);
    const audioHash = createHash('sha256').update(audio).digest('hex');

    // V7: known spots are recognised by their fingerprint, without AI. When they cover the
    // whole chunk, it is not transcribed at all.
    const covered = await this.fingerprints.scanChunk(chunk, audio).catch((err: Error) => {
      this.logger.warn(`Fingerprint scan of chunk ${chunk.id} failed: ${err.message}`);
      return false;
    });
    if (covered) {
      const skipped = await this.prisma.audioChunk.update({
        where: { id: chunk.id },
        data: { status: 'transcribed', audioHash, transcriptionSkipped: true },
      });
      this.events.emit('chunk.ready', chunk.sessionId, chunkView(skipped));
      await this.detection.onChunkDone(chunk.sessionId, chunk.station);
      return;
    }
    const provider = this.transcriber.name;

    let words: Word[];
    let fromCache = false;
    const cached = await this.prisma.transcriptionCache.findUnique({
      where: { audioHash_provider: { audioHash, provider } },
    });
    if (cached) {
      words = cached.words as Word[];
      fromCache = true;
    } else if (process.env.TRANSCRIPTION_CACHE_ONLY === 'true') {
      // Online deployment (V7): cached transcripts only, never a paid transcription call.
      throw new UnrecoverableError('Not in the transcription cache (cache-only mode)');
    } else {
      const dir = join(tmpdir(), 'audion-transcription');
      await mkdir(dir, { recursive: true });
      const file = join(dir, `${audioHash}.mp3`);
      await writeFile(file, audio);
      try {
        const started = Date.now();
        const result = await this.transcriber.transcribe(file);
        const latencyMs = Date.now() - started;
        words = result.words;
        await this.prisma.transcriptionCache.upsert({
          where: { audioHash_provider: { audioHash, provider } },
          create: {
            audioHash,
            provider,
            model: result.model,
            words: result.words,
            audioSeconds: result.audioSeconds,
          },
          update: {},
        });
        await this.costs.recordTranscription(chunk.sessionId, provider, result.model, result.audioSeconds, latencyMs);
      } finally {
        await rm(file, { force: true });
      }
    }

    const absolute = toAbsoluteWords(
      { index: chunk.index, startMs: chunk.startMs, durationMs: chunk.endMs - chunk.startMs },
      chunk.last,
      words,
    );
    const updated = await this.prisma.$transaction(async (tx) => {
      // Guard against a retried job that already stored its words.
      const fresh = await tx.audioChunk.findUnique({ where: { id: chunk.id }, select: { status: true } });
      if (fresh?.status !== 'pending') return null;
      await tx.transcriptWord.createMany({
        data: absolute.map((w) => ({
          sessionId: chunk.sessionId,
          station: chunk.station,
          word: w.word,
          startMs: w.startMs,
          endMs: w.endMs,
          chunkIndex: chunk.index,
        })),
      });
      return tx.audioChunk.update({
        where: { id: chunk.id },
        data: { status: 'transcribed', audioHash, fromCache },
      });
    });
    if (!updated) return;

    this.events.emit('transcript.words', chunk.sessionId, {
      station: chunk.station,
      words: absolute.map((w) => [w.word, w.startMs, w.endMs]),
    });
    this.events.emit('chunk.ready', chunk.sessionId, chunkView(updated));
    await this.detection.onChunkDone(chunk.sessionId, chunk.station);
  }

  /** After the last attempt, the chunk is marked failed so detection does not wait for it. */
  @OnWorkerEvent('failed')
  async onFailed(job: Job<TranscriptionJob> | undefined, err: Error) {
    if (!job || (job.attemptsMade < (job.opts.attempts ?? 1) && !(err instanceof UnrecoverableError))) return;
    this.logger.error(`Chunk ${job.data.chunkId} not transcribed: ${err.message}`);
    const chunk = await this.prisma.audioChunk
      .update({
        where: { id: BigInt(job.data.chunkId) },
        data: { status: 'failed', error: err.message.slice(0, 500) },
      })
      .catch(() => null);
    if (!chunk) return;
    this.events.emit('chunk.ready', chunk.sessionId, chunkView(chunk));
    await this.detection.onChunkDone(chunk.sessionId, chunk.station);
  }
}
