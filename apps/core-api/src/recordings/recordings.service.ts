import { basename, extname } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { Buckets, StorageService } from '../storage/storage.service.js';

export const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'];

/**
 * Stations of the demo (stream URLs from scripts/record-radios.sh; live mode in V6).
 * RMC is left out: its HLS stream freezes (poc/RESULTS.md) and its recordings are a few seconds.
 */
export const KNOWN_STATIONS = [
  { name: 'nrj', label: 'NRJ', streamUrl: 'https://streaming.nrjaudio.fm/ou5k6tirv93h' },
  { name: 'rtl', label: 'RTL', streamUrl: 'http://icecast.rtl.fr/rtl-1-44-128' },
  { name: 'skyrock', label: 'Skyrock', streamUrl: 'https://icecast.skyrock.net/s/natio_mp3_128k' },
];
const DEMO_STATIONS = KNOWN_STATIONS.map((s) => s.name);

/** Only recording days are played in the demo (not the test-set `excerpts/`, kept for the evals). */
const isRecordingDay = (collection: string) => /^\d{4}-\d{2}-\d{2}$/.test(collection);

export type Described = {
  key: string;
  collection: string;
  station: string;
  file: string;
  date: string | null;
  recordedAt: Date | null;
};

/** Offset of a time zone from UTC at a given instant, in minutes. */
function tzOffsetMinutes(at: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName')?.value; // "GMT+1"
  const m = /GMT([+-]\d+)(?::(\d+))?/.exec(name ?? '');
  return m ? Number(m[1]) * 60 + Math.sign(Number(m[1])) * Number(m[2] ?? 0) : 0;
}

/**
 * Layout `<date>/<station>/<station>_HH-MM-SS.mp3` (scripts/record-radios.sh), or a flat
 * name starting with the station, e.g. `excerpts/nrj_2026-11-30_15-12-30.mp3`.
 * recordedAt: wall-clock start of the file, when the names allow it. File names carry the
 * local time of the machine that recorded them (`timeZone`, RECORDINGS_TZ).
 */
export function describeKey(key: string, timeZone = 'Europe/Paris'): Described {
  const parts = key.split('/');
  const file = basename(key);
  const datePart = parts.find((p) => /^\d{4}-\d{2}-\d{2}$/.test(p)) ?? null;
  const station =
    parts.length >= 3 && datePart === parts[parts.length - 3]
      ? parts[parts.length - 2]!
      : (file.split(/[_-]/)[0] ?? 'unknown');
  const date = datePart ?? /\d{4}-\d{2}-\d{2}/.exec(file)?.[0] ?? null;
  const time = /(\d{2})-(\d{2})-(\d{2})(?:\.[a-z0-9]+)?$/i.exec(file);
  let recordedAt: Date | null = null;
  if (date && time) {
    const utc = new Date(`${date}T${time[1]}:${time[2]}:${time[3]}Z`);
    recordedAt = new Date(utc.getTime() - tzOffsetMinutes(utc, timeZone) * 60_000);
  }
  return {
    key,
    collection: parts.length > 1 ? parts[0]! : 'root',
    station: station.toLowerCase(),
    file,
    date,
    recordedAt,
  };
}

const SYNC_EVERY_MS = 60_000;

/** Recordings come from the Garage `recordings` bucket, never from disk (V2). */
@Injectable()
export class RecordingsService {
  private readonly logger = new Logger(RecordingsService.name);
  private lastSync = 0;

  private readonly timeZone: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    config: ConfigService,
  ) {
    this.timeZone = config.get<string>('RECORDINGS_TZ') || 'Europe/Paris';
  }

  /** Mirrors the bucket content into recording_files (and the known stations). */
  async sync(force = false) {
    if (!force && Date.now() - this.lastSync < SYNC_EVERY_MS) return;
    this.lastSync = Date.now();
    for (const s of KNOWN_STATIONS) {
      await this.prisma.station.upsert({ where: { name: s.name }, create: s, update: s });
    }
    await this.prisma.station.deleteMany({ where: { name: { notIn: DEMO_STATIONS } } });
    const objects = await this.storage.list(Buckets.recordings);
    const files = objects
      .filter((o) => o.Key && AUDIO_EXTENSIONS.includes(extname(o.Key).toLowerCase()))
      .map((o) => ({ ...describeKey(o.Key!, this.timeZone), sizeBytes: BigInt(o.Size ?? 0) }));
    await this.prisma.$transaction([
      this.prisma.recordingFile.deleteMany({ where: { key: { notIn: files.map((f) => f.key) } } }),
      ...files.map((f) =>
        this.prisma.recordingFile.upsert({
          where: { key: f.key },
          create: f,
          update: { ...f, syncedAt: new Date() },
        }),
      ),
    ]);
    this.logger.log(`${files.length} recordings in Garage`);
  }

  /** Recording days with their demo stations, latest first. */
  async list() {
    await this.sync();
    const rows = await this.prisma.recordingFile.groupBy({
      by: ['collection', 'station'],
      where: { station: { in: DEMO_STATIONS } },
      _count: { key: true },
      _min: { recordedAt: true },
      _max: { recordedAt: true },
      orderBy: [{ collection: 'desc' }, { station: 'asc' }],
    });
    const collections = new Map<string, { collection: string; stations: object[] }>();
    for (const r of rows) {
      if (!isRecordingDay(r.collection)) continue;
      const c = collections.get(r.collection) ?? { collection: r.collection, stations: [] };
      c.stations.push({
        station: r.station,
        files: r._count.key,
        from: r._min.recordedAt,
        to: r._max.recordedAt,
      });
      collections.set(r.collection, c);
    }
    return [...collections.values()];
  }

  /** Files of one station in a collection, in recording order. */
  async files(collection: string, station: string) {
    await this.sync();
    if (!isRecordingDay(collection) || !DEMO_STATIONS.includes(station)) return [];
    return this.prisma.recordingFile.findMany({
      where: { collection, station },
      orderBy: { key: 'asc' },
    });
  }
}
