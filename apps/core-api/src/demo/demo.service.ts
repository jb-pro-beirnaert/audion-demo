import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { EventsService } from '../events/events.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DETECTION_TICK_QUEUE, TRANSCRIPTION_QUEUE } from '../queue/queues.js';
import { RecordingsService } from '../recordings/recordings.service.js';
import { Buckets, StorageService } from '../storage/storage.service.js';
import { IngestClient, type IngestSource, type IngestState } from './ingest.client.js';

export const SPEEDS = [1, 2, 5, 10, 50, 100];
const POLL_MS = 2_000;

export type StartRecordings = { collection: string; stations: string[]; speed: number };

/**
 * Demo control (specs/v2): one active session at a time, relayed to Ingest.
 * While a session runs, Ingest's clock and progress are polled and pushed as demo.state.
 */
@Injectable()
export class DemoService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DemoService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ingest: IngestClient,
    private readonly recordings: RecordingsService,
    private readonly storage: StorageService,
    private readonly events: EventsService,
    @InjectQueue(TRANSCRIPTION_QUEUE) private readonly transcription: Queue,
    @InjectQueue(DETECTION_TICK_QUEUE) private readonly ticks: Queue,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.poll().catch(() => undefined), POLL_MS);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private active() {
    return this.prisma.demoSession.findFirst({
      where: { status: { in: ['pending', 'processing', 'paused'] } },
      orderBy: { createdAt: 'desc' },
      include: { stations: true },
    });
  }

  async startRecordings(req: StartRecordings) {
    const stations = [...new Set(req.stations ?? [])];
    if (stations.length < 1 || stations.length > 4) throw new BadRequestException('Pick 1 to 4 stations');
    if (!SPEEDS.includes(req.speed)) throw new BadRequestException(`speed must be one of ${SPEEDS.join(', ')}`);
    const sources: (IngestSource & { airedAtBase: Date | null })[] = [];
    for (const station of stations) {
      const files = await this.recordings.files(req.collection, station);
      if (files.length === 0) throw new NotFoundException(`No recording for ${station} in ${req.collection}`);
      sources.push({
        station,
        bucket: Buckets.recordings,
        keys: files.map((f) => f.key),
        airedAtBase: files[0]!.recordedAt,
      });
    }
    return this.start('recordings', req.collection, req.speed, sources);
  }

  /** Upload mode: the file is already in Garage; one station, read as fast as possible. */
  async startUpload(sessionId: string, name: string, station: string, key: string) {
    return this.start('upload', name, 1, [{ station, bucket: Buckets.uploads, keys: [key], airedAtBase: null }], sessionId);
  }

  private async start(
    mode: 'recordings' | 'upload',
    sourceName: string,
    speed: number,
    sources: (IngestSource & { airedAtBase: Date | null })[],
    id?: string,
  ) {
    await this.stopActive('Stopped: a new session was started');
    const session = await this.prisma.demoSession.create({
      data: {
        ...(id ? { id } : {}),
        mode,
        sourceName,
        speed,
        status: 'processing',
        startedAt: new Date(),
        stations: {
          create: sources.map((s) => ({
            station: s.station,
            bucket: s.bucket,
            keys: s.keys,
            airedAtBase: s.airedAtBase,
          })),
        },
        detectorState: { create: sources.map((s) => ({ station: s.station })) },
      },
    });
    try {
      const state = await this.ingest.start({
        sessionId: session.id,
        mode,
        speed,
        sources: sources.map(({ station, bucket, keys }) => ({ station, bucket, keys })),
      });
      await this.saveClock(session.id, state);
    } catch (err) {
      await this.prisma.demoSession.update({
        where: { id: session.id },
        data: { status: 'failed', error: (err as Error).message },
      });
      throw new ConflictException((err as Error).message);
    }
    return this.state();
  }

  private async saveClock(sessionId: string, state: IngestState) {
    if (!state.clock) return;
    await this.prisma.demoSession.update({
      where: { id: sessionId },
      data: { clock: state.clock as unknown as Prisma.InputJsonValue },
    });
  }

  private async control(action: (s: { id: string }) => Promise<IngestState>, data: Prisma.DemoSessionUpdateInput) {
    const session = await this.active();
    if (!session) throw new ConflictException('No running session');
    const state = await action(session);
    await this.prisma.demoSession.update({ where: { id: session.id }, data });
    await this.saveClock(session.id, state);
    return this.state();
  }

  pause() {
    return this.control(() => this.ingest.pause(), { status: 'paused' });
  }

  resume() {
    return this.control(() => this.ingest.resume(), { status: 'processing' });
  }

  speed(speed: number) {
    if (!SPEEDS.includes(speed)) throw new BadRequestException(`speed must be one of ${SPEEDS.join(', ')}`);
    return this.control(() => this.ingest.speed(speed), { speed });
  }

  private async stopActive(reason: string) {
    const session = await this.active();
    await this.ingest.reset().catch((err: Error) => this.logger.warn(`Ingest reset: ${err.message}`));
    if (session) {
      await this.prisma.demoSession.update({
        where: { id: session.id },
        data: { status: 'failed', error: reason },
      });
    }
  }

  /**
   * Reset (specs/00-overview.md § 8): stop Ingest, drain the queues, delete the session's
   * data in the database and in Garage. Kept: recordings, transcription cache.
   */
  async reset(sessionId?: string) {
    const session = sessionId
      ? await this.prisma.demoSession.findUnique({ where: { id: sessionId } })
      : await this.active();
    await this.ingest.reset().catch((err: Error) => this.logger.warn(`Ingest reset: ${err.message}`));
    await Promise.all([this.transcription.drain(true), this.ticks.drain(true)]);
    if (!session) return { reset: null };
    const deleted =
      (await this.storage.deletePrefix(Buckets.chunks, `${session.id}/`)) +
      (await this.storage.deletePrefix(Buckets.uploads, `${session.id}/`));
    await this.prisma.demoSession.delete({ where: { id: session.id } });
    this.events.emit('demo.state', session.id, { reset: true });
    this.logger.log(`Session ${session.id} reset (${deleted} Garage objects deleted)`);
    return { reset: session.id };
  }

  /** Active session (or the latest one) with Ingest's live state. */
  async state() {
    const session =
      (await this.active()) ??
      (await this.prisma.demoSession.findFirst({ orderBy: { createdAt: 'desc' }, include: { stations: true } }));
    const ingest = await this.ingest.status().catch(() => ({ state: 'unreachable' }) as const);
    return {
      session,
      ingest: ingest.state !== 'unreachable' && 'sessionId' in ingest && ingest.sessionId === session?.id ? ingest : null,
      speeds: SPEEDS,
    };
  }

  private async poll() {
    const session = await this.active();
    if (!session) return;
    const ingest = await this.ingest.status();
    if (ingest.sessionId !== session.id) return;
    await this.saveClock(session.id, ingest);
    this.events.emit('demo.state', session.id, { session, ingest });
  }
}
