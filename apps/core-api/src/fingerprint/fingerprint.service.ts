import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Injectable, Logger } from '@nestjs/common';
import { EventsService } from '../events/events.service.js';
import type { AudioChunk } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ownedRange } from '../processing/timeline.js';
import { Buckets, StorageService } from '../storage/storage.service.js';
import { WatchService } from '../watch/watch.service.js';
import { bestCommonWindow, bestMatch, itemsToMs, msToItems } from './match.js';

const run = promisify(execFile);

/** Spots worth fingerprinting: produced spots of a plausible length (host reads vary). */
const SPOT_MIN_MS = 8_000;
const SPOT_MAX_MS = 60_000;
/** Minimum audio in common to recognise a spot (or all of it when shorter). */
const SPOT_MIN_OVERLAP_MS = 8_000;
/** Audio taken before / after an ad break to learn the station's jingles. */
const JINGLE_MS = 10_000;
const JINGLE_MIN_OVERLAP_MS = 4_000;
/** No ad ended within this time before an ad: it opens an ad break. */
const BREAK_GAP_MS = 90_000;
/** A jingle heard around this many ad breaks is confirmed. */
const JINGLE_CONFIRM_HITS = 2;
const CACHE_TTL_MS = 30_000;
/** Two breaks aired less than this apart are the same break (a replay). */
const SAME_BREAK_MS = 5 * 60_000;

type Fp = { fingerprint: number[]; durationS: number };

/**
 * Free audio cues (specs/v7): Chromaprint fingerprints of known spots, recognised later
 * without transcription or AI, and the stations' ad-break jingles learnt from the audio.
 * Runs in the worker (needs fpcalc and the chunk files).
 */
@Injectable()
export class FingerprintService {
  private readonly logger = new Logger(FingerprintService.name);
  private spots?: { at: number; count: number; list: { id: string; brandId: string; sourceAdId: string | null; durationMs: number; fp: number[] }[] };
  private jingles = new Map<string, { at: number; count: number; list: { kind: string; fp: number[] }[] }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly events: EventsService,
    private readonly watch: WatchService,
  ) {}

  async fpcalc(file: string): Promise<Fp> {
    // fpcalc 1.5 with FFmpeg 5 reports "End of file" as an error after a complete fingerprint:
    // keep its output whenever it holds the JSON.
    const stdout = await run('fpcalc', ['-ignore-errors', '-raw', '-signed', '-json', '-length', '300', file]).then(
      (r) => r.stdout,
      (err: { stdout?: string }) => {
        if (err.stdout?.includes('"fingerprint"')) return err.stdout;
        throw err;
      },
    );
    const out = JSON.parse(stdout) as { fingerprint: number[]; duration: number };
    return { fingerprint: out.fingerprint, durationS: out.duration };
  }

  /**
   * Audio of [startMs, endMs) of a station, rebuilt from its chunks (each over the part of the
   * timeline it owns, so the 2 s overlaps are not duplicated). Returns a WAV file path.
   */
  private async cut(sessionId: string, station: string, startMs: number, endMs: number, dir: string) {
    const chunks = await this.prisma.audioChunk.findMany({
      where: { sessionId, station, startMs: { lt: endMs }, endMs: { gt: startMs }, key: { not: null } },
      orderBy: { index: 'asc' },
    });
    const pieces: string[] = [];
    for (const c of chunks) {
      const [own0, own1] = ownedRange({ index: c.index, startMs: c.startMs, durationMs: c.endMs - c.startMs }, c.last);
      const from = Math.max(startMs, own0);
      const to = Math.min(endMs, own1, c.endMs);
      if (to <= from) continue;
      const src = join(dir, `c${c.index}.mp3`);
      await writeFile(src, await this.storage.getBuffer(Buckets.chunks, c.key!));
      const piece = join(dir, `p${c.index}.wav`);
      await run('ffmpeg', ['-v', 'error', '-y', '-ss', ((from - c.startMs) / 1000).toFixed(3), '-t', ((to - from) / 1000).toFixed(3), '-i', src, '-ac', '1', '-ar', '11025', piece]);
      pieces.push(piece);
    }
    if (pieces.length === 0) return null;
    const out = join(dir, 'cut.wav');
    if (pieces.length === 1) return pieces[0]!;
    const list = join(dir, 'list.txt');
    await writeFile(list, pieces.map((p) => `file '${p}'`).join('\n'));
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, out]);
    return out;
  }

  private async withDir<T>(fn: (dir: string) => Promise<T>) {
    const dir = await mkdtemp(join(tmpdir(), 'fp-'));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** After an ad is analysed: fingerprint it if it is a new spot (not one already known). */
  async learnSpot(adId: string) {
    const ad = await this.prisma.ad.findUnique({ where: { id: adId } });
    if (!ad?.brandId || ad.type !== 'spot' || ad.source !== 'detector') return;
    const durationMs = ad.endMs - ad.startMs;
    if (durationMs < SPOT_MIN_MS || durationMs > SPOT_MAX_MS) return;
    const fp = await this.withDir(async (dir) => {
      const wav = await this.cut(ad.sessionId, ad.station, ad.startMs, ad.endMs, dir);
      return wav ? this.fpcalc(wav) : null;
    });
    if (!fp || fp.fingerprint.length < msToItems(SPOT_MIN_MS)) return;
    const known = await this.prisma.adFingerprint.findMany({ where: { brandId: ad.brandId } });
    for (const k of known) {
      const shorter = Math.min(k.fingerprint.length, fp.fingerprint.length);
      if (bestMatch(fp.fingerprint, k.fingerprint, Math.round(shorter * 0.8))) return; // same spot
    }
    await this.prisma.adFingerprint.create({
      data: { brandId: ad.brandId, sourceAdId: ad.id, durationMs, fingerprint: fp.fingerprint },
    });
    this.spots = undefined;
    this.logger.log(`New spot fingerprint (${(durationMs / 1000).toFixed(0)} s) from ad ${ad.id}`);
  }

  /**
   * After an ad closes: when it opens an ad break, learn the station's jingles from the audio
   * just before it (break start) and just after the previous break (break end).
   */
  async learnJingles(adId: string) {
    const ad = await this.prisma.ad.findUnique({ where: { id: adId } });
    if (!ad || ad.status !== 'closed') return;
    const before = await this.prisma.ad.findFirst({
      where: { sessionId: ad.sessionId, station: ad.station, id: { not: ad.id }, endMs: { gt: ad.startMs - BREAK_GAP_MS, lte: ad.startMs + 2_000 } },
    });
    if (before || ad.startMs < JINGLE_MS) return; // not the first ad of a break
    await this.learnJingle(ad.sessionId, ad.station, 'start', ad.startMs - JINGLE_MS, ad.startMs);
    const previousBreakEnd = await this.prisma.ad.findFirst({
      where: { sessionId: ad.sessionId, station: ad.station, status: 'closed', endMs: { lte: ad.startMs - BREAK_GAP_MS } },
      orderBy: { endMs: 'desc' },
    });
    if (previousBreakEnd) {
      await this.learnJingle(ad.sessionId, ad.station, 'end', previousBreakEnd.endMs, previousBreakEnd.endMs + JINGLE_MS);
    }
  }

  private async learnJingle(sessionId: string, station: string, kind: 'start' | 'end', fromMs: number, toMs: number) {
    const fp = await this.withDir(async (dir) => {
      const wav = await this.cut(sessionId, station, fromMs, toMs, dir);
      return wav ? this.fpcalc(wav) : null;
    });
    if (!fp || fp.fingerprint.length < msToItems(JINGLE_MIN_OVERLAP_MS)) return;
    const st = await this.prisma.sessionStation.findUnique({
      where: { sessionId_station: { sessionId, station } },
      include: { session: { select: { startedAt: true, createdAt: true } } },
    });
    const airedAt = new Date((st?.airedAtBase ?? st?.session.startedAt ?? st?.session.createdAt ?? new Date()).getTime() + fromMs);
    const win = msToItems(JINGLE_MIN_OVERLAP_MS);
    const candidates = await this.prisma.stationJingle.findMany({ where: { station, kind } });
    // The jingle is a few seconds inside the window: look for a common stretch, not a whole match.
    const same = candidates
      .map((c) => ({ c, m: bestCommonWindow(fp.fingerprint, c.fingerprint, win) }))
      .filter((x) => x.m)
      .sort((x, y) => x.m!.ber - y.m!.ber)[0];
    if (same) {
      // A replay of the same recording is the same break: only another air time counts.
      if (same.c.airedAts.some((t) => Math.abs(t.getTime() - airedAt.getTime()) < SAME_BREAK_MS)) return;
      const hits = same.c.hits + 1;
      const confirmed = hits >= JINGLE_CONFIRM_HITS;
      await this.prisma.stationJingle.update({
        where: { id: same.c.id },
        data: {
          hits,
          airedAts: { push: airedAt },
          confirmed,
          // Keep only the common stretch: that is the jingle itself.
          ...(confirmed && !same.c.confirmed ? { fingerprint: fp.fingerprint.slice(same.m!.startA, same.m!.startA + win) } : {}),
        },
      });
      if (!same.c.confirmed && confirmed) {
        this.jingles.delete(station);
        this.logger.log(`Ad-break ${kind} jingle confirmed for ${station}`);
      }
    } else {
      await this.prisma.stationJingle.create({ data: { station, kind, fingerprint: fp.fingerprint, airedAts: [airedAt] } });
    }
  }

  /** Cached, but reloaded as soon as the count changes: a reset (in the API) deletes them. */
  private async knownSpots() {
    const count = await this.prisma.adFingerprint.count();
    if (!this.spots || this.spots.count !== count || Date.now() - this.spots.at > CACHE_TTL_MS) {
      const list = await this.prisma.adFingerprint.findMany();
      this.spots = { at: Date.now(), count: list.length, list: list.map((f) => ({ id: f.id, brandId: f.brandId, sourceAdId: f.sourceAdId, durationMs: f.durationMs, fp: f.fingerprint })) };
    }
    return this.spots.list;
  }

  private async confirmedJingles(station: string) {
    const count = await this.prisma.stationJingle.count({ where: { station, confirmed: true } });
    const cached = this.jingles.get(station);
    if (cached && cached.count === count && Date.now() - cached.at < CACHE_TTL_MS) return cached.list;
    const list = (await this.prisma.stationJingle.findMany({ where: { station, confirmed: true } })).map((j) => ({ kind: j.kind, fp: j.fingerprint }));
    this.jingles.set(station, { at: Date.now(), count: list.length, list });
    return list;
  }

  /**
   * Scans a speech chunk before transcription: known spots become ads at once (analysis copied
   * from the spot's first airing: no transcription, detection or analysis call), and confirmed
   * jingles become audio cues for the detector. Returns true when known spots cover the whole
   * part of the timeline the chunk owns (its transcription can then be skipped).
   */
  async scanChunk(chunk: AudioChunk, audio: Buffer, opts: { spots: boolean } = { spots: true }): Promise<boolean> {
    const spots = opts.spots ? await this.knownSpots() : [];
    const jingles = await this.confirmedJingles(chunk.station);
    if (spots.length === 0 && jingles.length === 0) return false;
    const fp = await this.withDir(async (dir) => {
      const f = join(dir, 'chunk.mp3');
      await writeFile(f, audio);
      return this.fpcalc(f);
    });
    const covered: [number, number][] = [];

    for (const spot of spots) {
      const minOverlap = Math.min(spot.fp.length, msToItems(SPOT_MIN_OVERLAP_MS));
      const m = bestMatch(fp.fingerprint, spot.fp, minOverlap);
      if (!m) continue;
      const startMs = chunk.startMs + itemsToMs(m.offset);
      const endMs = startMs + spot.durationMs;
      covered.push([startMs, endMs]);
      await this.recogniseAiring(chunk, spot, startMs, endMs, 1 - m.ber);
    }

    for (const j of jingles) {
      const m = bestMatch(fp.fingerprint, j.fp, Math.min(j.fp.length, msToItems(JINGLE_MIN_OVERLAP_MS)));
      if (!m) continue;
      // A start jingle opens the break when it ends; an end jingle closes it when it starts.
      const positionMs = chunk.startMs + itemsToMs(j.kind === 'start' ? m.offset + j.fp.length : m.offset);
      await this.prisma.audioCue.upsert({
        where: { sessionId_station_positionMs_kind: { sessionId: chunk.sessionId, station: chunk.station, positionMs, kind: `break_${j.kind}` } },
        create: { sessionId: chunk.sessionId, station: chunk.station, positionMs, kind: `break_${j.kind}` },
        update: {},
      });
    }

    const [own0, own1] = ownedRange({ index: chunk.index, startMs: chunk.startMs, durationMs: chunk.endMs - chunk.startMs }, chunk.last);
    const to = Math.min(own1, chunk.endMs);
    let cursor = own0;
    for (const [a, b] of covered.sort((x, y) => x[0] - y[0])) if (a <= cursor + 500) cursor = Math.max(cursor, b);
    return cursor >= to - 500;
  }

  /** Music chunks are not transcribed, but a jingle can sit in them: scan for jingles only. */
  async scanJingles(chunkId: bigint) {
    const chunk = await this.prisma.audioChunk.findUnique({ where: { id: chunkId } });
    if (!chunk?.key || (await this.confirmedJingles(chunk.station)).length === 0) return;
    await this.scanChunk(chunk, await this.storage.getBuffer(Buckets.chunks, chunk.key), { spots: false });
  }

  /** One airing of a known spot: an ad created without AI, unless one is already there. */
  private async recogniseAiring(
    chunk: AudioChunk,
    spot: { id: string; brandId: string; sourceAdId: string | null; durationMs: number },
    startMs: number,
    endMs: number,
    confidence: number,
  ) {
    const existing = await this.prisma.ad.findFirst({
      where: { sessionId: chunk.sessionId, station: chunk.station, startMs: { lt: endMs - 5_000 }, endMs: { gt: startMs + 5_000 } },
    });
    if (existing) return;
    const source = spot.sourceAdId ? await this.prisma.ad.findUnique({ where: { id: spot.sourceAdId } }) : null;
    // Deleting a session deletes the fingerprints learnt from its ads; a source ad can still be
    // missing in a race with a reset: the brand still knows the sector.
    const brand = source?.sector ? null : await this.prisma.brand.findUnique({ where: { id: spot.brandId }, select: { sector: true } });
    const st = await this.prisma.sessionStation.findUnique({
      where: { sessionId_station: { sessionId: chunk.sessionId, station: chunk.station } },
      include: { session: { select: { startedAt: true, createdAt: true } } },
    });
    const base = st?.airedAtBase ?? st?.session.startedAt ?? st?.session.createdAt ?? new Date();
    const ad = await this.prisma.ad.create({
      data: {
        sessionId: chunk.sessionId,
        station: chunk.station,
        startMs,
        endMs,
        status: 'closed',
        confidence: Math.round(confidence * 100) / 100,
        cues: ['empreinte audio'],
        source: 'fingerprint',
        airedAt: new Date(base.getTime() + startMs),
        brandId: spot.brandId,
        analysisStatus: 'done',
        sector: source?.sector ?? brand?.sector,
        type: source?.type ?? 'spot',
        message: source?.message,
        offer: source?.offer,
        target: source?.target,
        callToAction: source?.callToAction,
        legalMentions: source?.legalMentions,
        analyzedAt: new Date(),
      },
      include: { brand: true },
    });
    // updateMany: the fingerprint may have been deleted by a reset meanwhile.
    await this.prisma.adFingerprint.updateMany({ where: { id: spot.id }, data: { matches: { increment: 1 } } });
    this.events.emit('ad.closed', chunk.sessionId, ad);
    this.events.emit('ad.analyzed', chunk.sessionId, ad);
    void this.watch.consider(ad.id);
  }
}
