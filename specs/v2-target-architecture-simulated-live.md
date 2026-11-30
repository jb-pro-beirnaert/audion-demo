# V2 — Target architecture and simulated live

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
Move to the target architecture and deliver "wow" moment #1: **listening to the radio while ads get highlighted the moment you hear them.**

## New services
`ingest` (Go), `audio-classifier` (Python), `garage` + `garage-init`, `recordings-import`, `redis`, `worker`.

The `worker` is not a new project: it is the same NestJS code as `core-api` (`apps/core-api`), started from a second entry point `src/worker.ts` that boots NestJS without an HTTP server and only processes BullMQ jobs. Same Docker image, different command (`node dist/main.js` for the API, `node dist/worker.js` for the worker), so workers can be scaled independently.

## Service creation
Per `00-overview.md` § 2, these services have no framework scaffolding, so Claude Code created them.
- [x] `apps/ingest`: `go mod init audion/ingest` (run in a `golang:1.25-alpine` container: no Go on the host)
- [x] `apps/audio-classifier`: already created in V0 (Dockerfile + `requirements.txt`); `server.py` added
- [x] BullMQ, ioredis and the S3 SDK added with `npm install`; modules with `nest g`

## Features

### Ingest (Go)
- [x] Control API called by NestJS: `start`, `pause`, `resume`, `reset`, `speed`; mode, session, stations.
- [x] **Recordings** reader: reads files from the Garage `recordings` bucket (never from disk) with a simulated clock, speed x1, x2, x5, x10, x50, x100; 1 to 4 stations in parallel.
- [x] **Uploaded file** reader: reads the file from Garage, as fast as possible.
- [x] Cuts 30 s chunks with a 2 s overlap; time = **position in the audio**, never the wall clock.
- [x] Calls the classifier for each chunk.
- [x] Uploads the chunk to Garage, then `POST /chunks` to NestJS (path, station, absolute start and end, type).
- [x] The live radio mode is prepared in the reader interface but implemented in V6.

### Audio classifier (Python)
- [x] `POST /classify`: receives a chunk, returns the duration of speech and of music.
- [x] Ingest decides: speech if at least the threshold chosen in V0 (3 s proposed), music otherwise.

### Garage
- [x] `garage` container + `garage-init` container that creates the node, the key and the buckets on first start.
- [x] Buckets: `recordings`, `chunks`, `uploads`, `spots`.
- [x] `recordings-import` one-shot container: after `garage-init`, copies files from `RADIO_DIR` (mounted read-only) into `recordings`, skipping files already present. Key layout: `<date>/<station>/<file>.mp3`.
- [x] Recordings listed in `stations` from the bucket content (date, station, files).
- [x] Optional `garage-ui` container (community Garage web UI, maintained project to be picked at implementation time), connected to Garage's admin API, under the `tools` Compose profile: `docker compose --profile tools up`. Not part of the demo.

### Core API (NestJS)
- [x] `POST /chunks`: stores the chunk; speech → transcription job; music → status `ignored`.
- [x] Control: `POST /demo/start|pause|reset|speed`, relayed to Ingest.
- [x] Upload moved to Garage.
- [x] **BullMQ transcription worker**: downloads from Garage, transcribes, stores words, triggers detection.
- [x] Transcription **cache** keyed by audio hash; above x10, the recordings mode reads from the cache.
- [x] Rate limiting towards the transcription APIs.
- [x] Transcription interface: add **Groq** next to Voxtral, selected by configuration.
- [x] Detection only advances up to the last continuous point; passes are batched at x50, x100 and for uploads (at most one every few seconds per station).
- [x] **SSE** `GET /events`: `demo.state`, `chunk.ready`, `transcript.words`, `ad.opened`, `ad.closed`.
- [x] Signed Garage URLs for chunk playback.

### Front end
- [x] **Control panel**: mode (recordings, upload), stations (1 to 4), start, pause, reset, speed.
- [x] One player per station with switching; continuous chunk playback from Garage.
- [x] **Short playback delay**: the player runs 30 to 60 s behind processing, so the ad gets highlighted as you hear it.
- [x] Scrolling transcript; music zones shown as "music, not transcribed".
- [x] Feed of detected ads across all stations.
- [x] Switch from polling to SSE.

### Docker Compose
- [x] Add `ingest`, `audio-classifier`, `garage`, `garage-init`, `recordings-import`, `redis`, `worker`.
- [x] `worker` built from the `core-api` image, with the worker start command.
- [x] `RADIO_DIR` mounted read-only into `recordings-import` only.

## Acceptance criteria
- [x] `docker compose up` starts everything, Garage initialised and recordings imported automatically (51 files imported).
- [x] A second `docker compose up` does not re-upload recordings already in Garage (`uploaded=0 alreadyPresent=51`).
- [x] Two `worker` containers can run side by side without processing the same job twice (`--scale worker=2`: 17 transcriptions, 17 cost events, no duplicated word).
- [ ] 4 stations at x1: each ad is highlighted while you hear it. *Checked with 2 stations at x5 in the browser (player ~45 s behind, ad highlighted while heard); a full 4-station x1 listening session is left to Jean-Bryce.*
- [ ] At x10, x50 and x100 the system keeps up without errors or lost chunks. *x10 and x100 (3 excerpts) end with every chunk processed and no error. On a first run above ~x30, chunks are emitted late (classifier-bound, see Decisions), never lost; replays are instant (classifier cache).*
- [x] Pause then resume: no time drift (clock frozen over 5 s of pause; time is the audio position).
- [x] Music chunks are not transcribed; no test-set ad is lost (`eval_music_filter.py`: 6/54 chunks skipped, 0/28 ads lost).
- [x] Replaying the same session makes no transcription call (cache): NRJ replay, 16/16 chunks from cache.
- [x] Voxtral and Groq can be swapped through configuration (`TRANSCRIPTION_PROVIDER`; Groq provider called live from the worker container).

## Decisions taken during V2
- **Garage**: `dxflrs/garage:v2.1.0`, single node, config in `infra/garage/garage.toml`. `garage-init` (alpine + curl + jq) configures layout, key and buckets through the **admin API v2**, idempotently. Local dev credentials have defaults in `compose.yaml` (like Postgres), overridable in `.env`.
- **`recordings-import`** reuses the Ingest image (`ingest import`): no extra tool, same S3 code. A file is skipped when an object with the same key and size exists.
- **Recordings layout**: a "collection" is the first folder of the key (a day such as `2026-11-30`, or `excerpts`). `recording_files` mirrors the bucket (synced every 60 s or on `POST /recordings/sync`). `recordedAt` comes from the file name (Paris time) and gives each session station an `airedAtBase`, so ads show their real air time.
- **Absolute time** = position in the station's audio (files of a station concatenated with the ffmpeg concat demuxer). Unreadable files (truncated last file of a recording) are skipped.
- **Ingest pipeline**: per station, chunks are prepared (cut, classified, uploaded) up to 12 ahead of the clock by 2 workers, then emitted **in order** when the clock reaches their end (recordings) or right away (upload). The clock starts paused while files are downloaded. A chunk that fails 3 times is sent as `type: failed` (never silently lost); an unclassifiable chunk is treated as speech.
- **Chunks** are 128 kb/s MP3 (good enough to listen to, accepted by both STT APIs); the encoding is deterministic, so a chunk's hash is stable across replays.
- **Classifier**: `POST /classify` takes the raw audio as body (no multipart). inaSpeechSegmenter needs ~1 s CPU per 30 s chunk (~x30 real time per process; a second process barely helps on this machine), so results are **cached on disk by SHA-256** and the classifier runs `CLASSIFIER_WORKERS` processes. Consequence: a first run above ~x30 is classifier-bound (chunks late, none lost); replays at x100 are instant.
- **Transcription cache**: always read first (not only above x10), keyed by (audio hash, provider).
- **Rate limit**: BullMQ limiter shared by all workers, `TRANSCRIPTION_RATE_PER_SECOND` (3), `TRANSCRIPTION_CONCURRENCY` (4) per worker; 3 attempts with exponential backoff, then the chunk is `failed`.
- **Detection across processes**: `detector_state` holds the continuous point, the pass in flight and the last window; a pass is claimed with one atomic `UPDATE`. Batching: at x50, x100 and for uploads, at most one pass per `DETECTION_BATCH_INTERVAL_MS` (5 s) per station; a delayed BullMQ job (`detection-ticks`) retries when the interval elapses or after a failed pass.
- **Continuity**: a pass only reads words before the end of the continuous prefix of finished chunks (transcribed, ignored or failed), so out-of-order workers never leave a hole in a window.
- **Events**: published on Redis pub/sub by the API and the workers, relayed by the API on `GET /events?sessionId=`. The API polls Ingest every 2 s while a session runs and pushes `demo.state` (clock snapshot + progress); the front end interpolates the clock.
- **Playback**: Web Audio (`apps/web/src/player.ts`) fetches chunks through signed URLs (CORS set on the buckets by core-api at startup) and plays each one over the part it owns, gapless. "Listen live" starts 45 s behind the clock.
- **Control**: `POST /demo/resume` added next to start, pause, speed, reset. One active session at a time; starting a new one stops the previous one. Reset deletes the session (DB cascade + Garage prefixes) and drains the queues.
- **Dev Compose**: each Node container builds into its own `dist` (anonymous volume), so `deleteOutDir` is off in `nest-cli.json` and `tsBuildInfoFile` points into `dist` (both CLI-generated files, changed for this reason). The worker waits for core-api's healthcheck (`GET /health`), which installs `node_modules` and generates the Prisma client.
- **V1 data**: the migration keeps V1 sessions (station copied to `session_stations`); their audio is not replayable.
- **Garage UI**: `khairul169/garage-webui:1.1.0`, `tools` profile, port 3909.

## Out of scope
Analyst, dashboard, counter-ad, chat, live radio.
