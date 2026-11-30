import { mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { CostsService } from '../costs/costs.service.js';
import { DetectionService } from '../detection/detection.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  TRANSCRIPTION_PROVIDER,
  type TranscriptionProvider,
} from '../transcription/transcription.types.js';
import { cutChunk, probeDurationMs } from './ffmpeg.js';
import { planChunks, toAbsoluteWords } from './timeline.js';

/**
 * V1 pipeline, without a queue: chunk the file (30 s, 2 s overlap), transcribe each chunk,
 * store its words in absolute time, and hand over to detection after every chunk.
 */
@Injectable()
export class ProcessingService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ProcessingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly detection: DetectionService,
    private readonly costs: CostsService,
    @Inject(TRANSCRIPTION_PROVIDER) private readonly transcriber: TranscriptionProvider,
  ) {}

  /** Processing state is in memory in V1: a restart interrupts running sessions. */
  async onApplicationBootstrap() {
    const { count } = await this.prisma.demoSession.updateMany({
      where: { status: { in: ['pending', 'processing'] } },
      data: { status: 'failed', error: 'Interrupted by a core-api restart' },
    });
    if (count > 0) this.logger.warn(`${count} interrupted session(s) marked as failed`);
  }

  /** Starts processing in the background; the caller does not wait. */
  start(sessionId: string) {
    this.process(sessionId).catch(async (err: Error) => {
      this.logger.error(`Session ${sessionId} failed: ${err.message}`);
      await this.prisma.demoSession
        .update({ where: { id: sessionId }, data: { status: 'failed', error: err.message } })
        .catch(() => undefined);
    });
  }

  private async process(sessionId: string) {
    const session = await this.prisma.demoSession.findUniqueOrThrow({ where: { id: sessionId } });
    const durationMs = await probeDurationMs(session.audioPath);
    const chunks = planChunks(durationMs);
    await this.prisma.demoSession.update({
      where: { id: sessionId },
      data: { status: 'processing', durationMs, chunksTotal: chunks.length, chunksDone: 0 },
    });

    const dir = join(tmpdir(), 'audion-chunks', sessionId);
    await mkdir(dir, { recursive: true });
    try {
      for (const chunk of chunks) {
        const file = join(dir, `chunk-${String(chunk.index).padStart(4, '0')}.mp3`);
        await cutChunk(session.audioPath, chunk.startMs, chunk.durationMs, file);
        const result = await this.transcriber.transcribe(file);
        await rm(file, { force: true });

        const isLast = chunk.index === chunks.length - 1;
        const words = toAbsoluteWords(chunk, isLast, result.words);
        await this.prisma.$transaction([
          this.prisma.transcriptWord.createMany({
            data: words.map((w) => ({
              sessionId,
              station: session.station,
              word: w.word,
              startMs: w.startMs,
              endMs: w.endMs,
              chunkIndex: chunk.index,
            })),
          }),
          this.prisma.demoSession.update({
            where: { id: sessionId },
            data: { chunksDone: chunk.index + 1 },
          }),
        ]);
        await this.costs.recordTranscription(
          sessionId,
          result.provider,
          result.model,
          result.audioSeconds,
        );
        if (isLast) await this.detection.onTranscriptionDone(sessionId, session.station);
        else await this.detection.onNewWords(sessionId, session.station);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
