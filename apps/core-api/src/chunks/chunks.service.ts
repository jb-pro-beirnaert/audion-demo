import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DetectionService } from '../detection/detection.service.js';
import { EventsService } from '../events/events.service.js';
import type { AudioChunk } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FINGERPRINT_QUEUE, TRANSCRIPTION_QUEUE, type FingerprintJob, type TranscriptionJob } from '../queue/queues.js';

/** Body of POST /chunks, sent by Ingest for every chunk (in order, per station). */
export type ChunkPing = {
  sessionId: string;
  station: string;
  index: number;
  startMs: number;
  endMs: number;
  key: string;
  type: 'speech' | 'music' | 'failed';
  speechS: number;
  musicS: number;
  last: boolean;
  error?: string;
  /** V7: stream title (ICY) during the chunk, live mode. */
  metadataTitle?: string;
};

/** Compact chunk shape sent to the front end (chunk.ready). */
export const chunkView = (c: AudioChunk) => ({
  station: c.station,
  index: c.index,
  startMs: c.startMs,
  endMs: c.endMs,
  type: c.type,
  status: c.status,
  last: c.last,
  metadataTitle: c.metadataTitle,
});

@Injectable()
export class ChunksService {
  private readonly logger = new Logger(ChunksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly detection: DetectionService,
    @InjectQueue(TRANSCRIPTION_QUEUE) private readonly queue: Queue<TranscriptionJob>,
    @InjectQueue(FINGERPRINT_QUEUE) private readonly fingerprints: Queue<FingerprintJob>,
  ) {}

  /** Stores the chunk; speech → transcription job, music → ignored, failed → skipped. */
  async receive(ping: ChunkPing) {
    const session = await this.prisma.demoSession.findUnique({
      where: { id: ping.sessionId },
      select: { id: true },
    });
    if (!session) throw new NotFoundException('Unknown session (reset?)');

    const status = ping.type === 'speech' ? 'pending' : ping.type === 'music' ? 'ignored' : 'failed';
    const data = {
      startMs: ping.startMs,
      endMs: ping.endMs,
      key: ping.key || null,
      type: ping.type,
      speechS: ping.speechS < 0 ? null : ping.speechS,
      musicS: ping.musicS,
      last: ping.last,
      error: ping.error ?? null,
      metadataTitle: ping.metadataTitle || null,
    } as const;
    // Idempotent: Ingest may resend a chunk after a timeout.
    const chunk = await this.prisma.audioChunk.upsert({
      where: {
        sessionId_station_index: { sessionId: ping.sessionId, station: ping.station, index: ping.index },
      },
      create: { sessionId: ping.sessionId, station: ping.station, index: ping.index, status, ...data },
      update: {},
    });
    if (ping.last) {
      await this.prisma.sessionStation.updateMany({
        where: { sessionId: ping.sessionId, station: ping.station },
        data: { chunksTotal: ping.index + 1 },
      });
    }
    this.events.emit('chunk.ready', ping.sessionId, chunkView(chunk));

    if (chunk.status === 'pending') {
      await this.queue.add(
        'transcribe',
        { chunkId: chunk.id.toString(), sessionId: chunk.sessionId },
        {
          jobId: `chunk-${chunk.id}`,
          attempts: 3,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        },
      );
    } else {
      if (chunk.status === 'ignored' && chunk.key) {
        await this.fingerprints.add('scan-jingles', { adId: '', chunkId: chunk.id.toString() }, { jobId: `scan-${chunk.id}`, removeOnComplete: true, removeOnFail: 100 });
      }
      if (chunk.status === 'failed') this.logger.warn(`Chunk ${ping.station}#${ping.index} failed in Ingest: ${ping.error}`);
      await this.detection.onChunkDone(ping.sessionId, ping.station);
    }
    return { id: chunk.id.toString(), status: chunk.status };
  }
}
