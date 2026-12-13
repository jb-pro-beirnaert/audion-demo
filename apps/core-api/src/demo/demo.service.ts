import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { EventsService } from '../events/events.service.js';
import { LangfuseService } from '../langfuse/langfuse.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DETECTION_TICK_QUEUE, TRANSCRIPTION_QUEUE } from '../queue/queues.js';
import { RecordingsService } from '../recordings/recordings.service.js';
import { Buckets, StorageService } from '../storage/storage.service.js';
import { WatchService } from '../watch/watch.service.js';
import { DetectionService } from '../detection/detection.service.js';
import { QuotaService } from '../quota/quota.service.js';
import { IngestClient, type IngestSource, type IngestState } from './ingest.client.js';

export const SPEEDS = [1, 2, 5, 10, 50, 100];
const POLL_MS = 2_000;

/** personaBrandId (V9): the fictional advertiser the demo is seen from; default persona when absent. */
export type StartRecordings = { collection: string; stations: string[]; speed: number; personaBrandId?: string };

/** Live radio stops on its own after this long (cost guardrail, specs/00-overview.md § 8). */
export const LIVE_MAX_MS = Number(process.env.LIVE_MAX_MINUTES ?? 60) * 60_000;
/** Extra time after the planned end before the watchdog stops a live session itself. */
const LIVE_GRACE_MS = 5 * 60_000;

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
    private readonly langfuse: LangfuseService,
    private readonly quota: QuotaService,
    private readonly detection: DetectionService,
    private readonly watch: WatchService,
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
    return this.start('recordings', req.collection, req.speed, sources, undefined, LIVE_MAX_MS, req.personaBrandId);
  }

  /** Live mode (V6): 1 to 4 station streams, stopped automatically after LIVE_MAX_MS. */
  async startLive(stations: string[], maxMinutes?: number, personaBrandId?: string) {
    // Online deployment (V7): no live radio (costs are unbounded and streams need egress).
    if (process.env.DISABLE_LIVE === 'true') throw new ForbiddenException('Live radio is disabled on this deployment');
    // A shorter live session can be asked for (tests, short demos); never longer than LIVE_MAX_MS.
    const maxMs = maxMinutes && maxMinutes > 0 ? Math.min(LIVE_MAX_MS, Math.round(maxMinutes * 60_000)) : LIVE_MAX_MS;
    const names = [...new Set(stations ?? [])];
    if (names.length < 1 || names.length > 4) throw new BadRequestException('Pick 1 to 4 stations');
    await this.recordings.sync(); // seeds the known stations
    const known = await this.prisma.station.findMany({ where: { name: { in: names }, streamUrl: { not: null } } });
    const missing = names.filter((n) => !known.some((k) => k.name === n));
    if (missing.length) throw new BadRequestException(`No stream URL for ${missing.join(', ')}`);
    const now = new Date();
    return this.start(
      'live',
      `Direct ${now.toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}`,
      1,
      known.map((k) => ({ station: k.name, bucket: '', keys: [], streamUrl: k.streamUrl!, airedAtBase: now })),
      undefined,
      maxMs,
      personaBrandId,
    );
  }

  /** Upload mode: the file is already in Garage; one station, read as fast as possible. */
  async startUpload(sessionId: string, name: string, station: string, key: string) {
    return this.start('upload', name, 1, [{ station, bucket: Buckets.uploads, keys: [key], airedAtBase: null }], sessionId);
  }

  private async start(
    mode: 'recordings' | 'upload' | 'live',
    sourceName: string,
    speed: number,
    sources: (IngestSource & { airedAtBase: Date | null })[],
    id?: string,
    maxMs = LIVE_MAX_MS,
    personaBrandId?: string,
  ) {
    await this.quota.consume('session');
    const personas = await this.watch.personas();
    const persona = personas.find((p) => p.id === personaBrandId) ?? personas[0];
    await this.stopActive('Stopped: a new session was started');
    const session = await this.prisma.demoSession.create({
      data: {
        ...(id ? { id } : {}),
        mode,
        sourceName,
        speed,
        status: 'processing',
        startedAt: new Date(),
        plannedEndAt: mode === 'live' ? new Date(Date.now() + maxMs) : null,
        personaBrandId: persona?.id ?? null,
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
        sources: sources.map(({ station, bucket, keys, streamUrl }) => ({ station, bucket, keys, streamUrl })),
        ...(mode === 'live' ? { maxDurationMs: maxMs } : {}),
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

  /**
   * Ends the active session without deleting anything: Ingest stops, the session is marked
   * done and keeps its ads, transcripts and counter-ads. Already queued chunks still get
   * processed. Reset (below) is the one that deletes.
   */
  async stop() {
    const session = await this.active();
    if (!session) throw new ConflictException('No running session');
    await this.ingest.reset().catch((err: Error) => this.logger.warn(`Ingest reset: ${err.message}`));
    await this.prisma.demoSession.update({ where: { id: session.id }, data: { status: 'done' } });
    this.events.emit('demo.state', session.id, { session: { ...session, status: 'done' } });
    return this.state();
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
   * Reset (specs/00-overview.md § 8, specs/v6): stop Ingest, drain the queues, delete the
   * sessions' data in the database, their files in Garage (chunks, uploads, counter-ad spots)
   * and their Langfuse traces, and the spot fingerprints learnt from their ads. Kept: recordings,
   * transcription cache, brands (fictional ones included) and the audit log. `all` resets every
   * session and also forgets every fingerprint and station jingle.
   */
  async reset(opts: { sessionId?: string; all?: boolean } = {}) {
    const started = Date.now();
    const sessions = opts.all
      ? await this.prisma.demoSession.findMany({ select: { id: true, createdAt: true } })
      : await (async () => {
          const s = opts.sessionId
            ? await this.prisma.demoSession.findUnique({ where: { id: opts.sessionId }, select: { id: true, createdAt: true } })
            : await this.active();
          return s ? [{ id: s.id, createdAt: s.createdAt }] : [];
        })();
    await this.ingest.reset().catch((err: Error) => this.logger.warn(`Ingest reset: ${err.message}`));
    await Promise.all([this.transcription.drain(true), this.ticks.drain(true)]);
    if (sessions.length === 0) return { reset: [], garageObjects: 0, langfuseTraces: 0 };

    const ids = sessions.map((s) => s.id);
    const counterAds = await this.prisma.counterAd.findMany({ where: { ad: { sessionId: { in: ids } } }, select: { id: true } });
    let garageObjects = 0;
    for (const id of ids) {
      garageObjects += await this.storage.deletePrefix(Buckets.chunks, `${id}/`);
      garageObjects += await this.storage.deletePrefix(Buckets.uploads, `${id}/`);
    }
    for (const ca of counterAds) garageObjects += await this.storage.deletePrefix(Buckets.spots, `counter-ads/${ca.id}/`);
    const langfuseTraces = await this.langfuse
      .deleteSessionTraces(sessions.map((x) => ({ id: x.id, from: x.createdAt })))
      .catch((err: Error) => (this.logger.warn(`Langfuse traces not deleted: ${err.message}`), 0));
    // Cascades: chunks, words, detector state, ads, counter-ads, cost events. Audio cues have no
    // relation (V7). Spot fingerprints go with the ads they were learnt from (their analysis is
    // copied from that ad: kept, a replay would recognise spots with an empty analysis and leave
    // holes in the detector's transcript). Resetting everything also forgets the station jingles.
    await this.prisma.audioCue.deleteMany({ where: { sessionId: { in: ids } } });
    const fingerprints = opts.all
      ? await this.prisma.adFingerprint.deleteMany({})
      : await this.prisma.adFingerprint.deleteMany({
          where: { sourceAdId: { in: (await this.prisma.ad.findMany({ where: { sessionId: { in: ids } }, select: { id: true } })).map((a) => a.id) } },
        });
    const jingles = opts.all ? await this.prisma.stationJingle.deleteMany({}) : { count: 0 };
    await this.prisma.demoSession.deleteMany({ where: { id: { in: ids } } });
    for (const id of ids) this.events.emit('demo.state', id, { reset: true });
    this.logger.log(
      `Reset ${ids.length} session(s) in ${Date.now() - started} ms: ${garageObjects} Garage objects, ${langfuseTraces} Langfuse traces, ${fingerprints.count} spot fingerprints, ${jingles.count} jingles`,
    );
    return { reset: ids, garageObjects, langfuseTraces, ms: Date.now() - started };
  }

  async stations() {
    await this.recordings.sync();
    return this.prisma.station.findMany({ orderBy: { name: 'asc' } });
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
    // Watchdog: a live session past its planned end (plus a grace period) is stopped here,
    // in case Ingest did not stop it itself.
    if (session.plannedEndAt && Date.now() > session.plannedEndAt.getTime() + LIVE_GRACE_MS) {
      this.logger.warn(`Live session ${session.id} past its planned end: stopping it`);
      await this.ingest.reset().catch(() => undefined);
      await this.prisma.demoSession.update({ where: { id: session.id }, data: { status: 'done', error: 'Stopped by the watchdog after the planned end' } });
      this.events.emit('demo.state', session.id, { session: { ...session, status: 'done' } });
      return;
    }
    // Self-healing: a pass whose callback was lost (agents or API restarted) is retried here
    // once it has timed out; otherwise a station with nothing more to transcribe would never end.
    const pendingStations = await this.prisma.detectorState.findMany({
      where: { sessionId: session.id, finished: false, OR: [{ inFlightPassId: null }, { inFlightSince: { lt: new Date(Date.now() - 180_000) } }] },
    });
    for (const st of pendingStations) await this.detection.requestPass(session.id, st.station);
    const ingest = await this.ingest.status();
    if (ingest.sessionId !== session.id) return;
    await this.saveClock(session.id, ingest);
    this.events.emit('demo.state', session.id, { session, ingest });
  }
}
