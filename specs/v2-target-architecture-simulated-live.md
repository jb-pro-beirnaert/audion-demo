# V2 — Target architecture and simulated live

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
Move to the target architecture and deliver "wow" moment #1: **listening to the radio while ads get highlighted the moment you hear them.**

## New services
`ingest` (Go), `audio-classifier` (Python), `garage` + `garage-init`, `recordings-import`, `redis`, `worker`.

The `worker` is not a new project: it is the same NestJS code as `core-api` (`apps/core-api`), started from a second entry point `src/worker.ts` that boots NestJS without an HTTP server and only processes BullMQ jobs. Same Docker image, different command (`node dist/main.js` for the API, `node dist/worker.js` for the worker), so workers can be scaled independently.

## Service creation (by Jean-Bryce)
- [ ] `apps/ingest`: `go mod init`
- [ ] `apps/audio-classifier`: `uv init` (or equivalent), then add inaSpeechSegmenter
- [ ] Add BullMQ, the S3 SDK and the required NestJS modules through `npm install` and `nest g`

## Features

### Ingest (Go)
- [ ] Control API called by NestJS: `start`, `pause`, `resume`, `reset`, `speed`; mode, session, stations.
- [ ] **Recordings** reader: reads files from the Garage `recordings` bucket (never from disk) with a simulated clock, speed x1, x2, x5, x10, x50, x100; 1 to 4 stations in parallel.
- [ ] **Uploaded file** reader: reads the file from Garage, as fast as possible.
- [ ] Cuts 30 s chunks with a 2 s overlap; time = **position in the audio**, never the wall clock.
- [ ] Calls the classifier for each chunk.
- [ ] Uploads the chunk to Garage, then `POST /chunks` to NestJS (path, station, absolute start and end, type).
- [ ] The live radio mode is prepared in the reader interface but implemented in V6.

### Audio classifier (Python)
- [ ] `POST /classify`: receives a chunk, returns the duration of speech and of music.
- [ ] Ingest decides: speech if at least the threshold chosen in V0 (3 s proposed), music otherwise.

### Garage
- [ ] `garage` container + `garage-init` container that creates the node, the key and the buckets on first start.
- [ ] Buckets: `recordings`, `chunks`, `uploads`, `spots`.
- [ ] `recordings-import` one-shot container: after `garage-init`, copies files from `RADIO_DIR` (mounted read-only) into `recordings`, skipping files already present. Key layout: `<date>/<station>/<file>.mp3`.
- [ ] Recordings listed in `stations` from the bucket content (date, station, files).
- [ ] Optional `garage-ui` container (community Garage web UI, maintained project to be picked at implementation time), connected to Garage's admin API, under the `tools` Compose profile: `docker compose --profile tools up`. Not part of the demo.

### Core API (NestJS)
- [ ] `POST /chunks`: stores the chunk; speech → transcription job; music → status `ignored`.
- [ ] Control: `POST /demo/start|pause|reset|speed`, relayed to Ingest.
- [ ] Upload moved to Garage.
- [ ] **BullMQ transcription worker**: downloads from Garage, transcribes, stores words, triggers detection.
- [ ] Transcription **cache** keyed by audio hash; above x10, the recordings mode reads from the cache.
- [ ] Rate limiting towards the transcription APIs.
- [ ] Transcription interface: add **Groq** next to Voxtral, selected by configuration.
- [ ] Detection only advances up to the last continuous point; passes are batched at x50, x100 and for uploads (at most one every few seconds per station).
- [ ] **SSE** `GET /events`: `demo.state`, `chunk.ready`, `transcript.words`, `ad.opened`, `ad.closed`.
- [ ] Signed Garage URLs for chunk playback.

### Front end
- [ ] **Control panel**: mode (recordings, upload), stations (1 to 4), start, pause, reset, speed.
- [ ] One player per station with switching; continuous chunk playback from Garage.
- [ ] **Short playback delay**: the player runs 30 to 60 s behind processing, so the ad gets highlighted as you hear it.
- [ ] Scrolling transcript; music zones shown as "music, not transcribed".
- [ ] Feed of detected ads across all stations.
- [ ] Switch from polling to SSE.

### Docker Compose
- [ ] Add `ingest`, `audio-classifier`, `garage`, `garage-init`, `recordings-import`, `redis`, `worker`.
- [ ] `worker` built from the `core-api` image, with the worker start command.
- [ ] `RADIO_DIR` mounted read-only into `recordings-import` only.

## Acceptance criteria
- [ ] `docker compose up` starts everything, Garage initialised and recordings imported automatically.
- [ ] A second `docker compose up` does not re-upload recordings already in Garage.
- [ ] Two `worker` containers can run side by side without processing the same job twice.
- [ ] 4 stations at x1: each ad is highlighted while you hear it.
- [ ] At x10, x50 and x100 the system keeps up without errors or lost chunks.
- [ ] Pause then resume: no time drift.
- [ ] Music chunks are not transcribed; no test-set ad is lost (music filter eval).
- [ ] Replaying the same session makes no transcription call (cache).
- [ ] Voxtral and Groq can be swapped through configuration.

## Out of scope
Analyst, dashboard, counter-ad, chat, live radio.
