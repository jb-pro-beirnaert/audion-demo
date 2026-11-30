# V1 — End-to-end MVP

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
The full path in its simplest form: **"I drop an audio file, and the ads show up."**

## Services in this version
`web`, `core-api`, `agents`, `postgres` — all started by `docker compose up` from this version on.
No Ingest, Garage, Redis or classifier yet.

## Service creation (by Jean-Bryce)
- [ ] `apps/web`: `npm create vite@latest web -- --template react-ts`
- [ ] `apps/core-api`: `npx @nestjs/cli new core-api`
- [ ] `apps/agents`: `npm create mastra@latest agents`
- [ ] Choose the ORM (open question) before the first migration

Claude Code then works inside these existing services.

## Features

### Core API (NestJS)
- [ ] `POST /uploads`: receives an audio file, stores it in a shared Docker volume, creates a `demo_session` (mode `upload`).
- [ ] `GET /recordings`: lists the recordings found on disk under `RADIO_DIR` (date, station, file); `POST /recordings/process`: processes a chosen recording the same way as an upload (mode `recordings`, no simulated clock yet).
- [ ] Simple chunking into 30 s chunks with a 2 s overlap (ffmpeg), no queue.
- [ ] Voxtral transcription of each chunk; words stored in `transcript_words` in **absolute time**; overlap duplicates removed (cut in the middle of the 2 s).
- [ ] `TranscriptionProvider` interface (single implementation: Voxtral).
- [ ] After each transcribed chunk: call the Mastra detection workflow with the text window (see Detection).
- [ ] Callback `POST /agents/detections`: applies the ad update rules.
- [ ] `GET /sessions/:id/transcript` and `GET /sessions/:id/ads` for the front end.
- [ ] `GET /sessions/:id/audio`: serves the uploaded file for playback.
- [ ] Usage recorded in `cost_events`.

### Detection (Mastra)
- [ ] Detector agent with a validated structured output: ads seen (start, end or "not seen yet", confidence, cues) + settled point.
- [ ] Sliding window: from the last settled point minus 20 to 30 s, or from the start of an open ad.
- [ ] Prompt: English instructions, states the input is French radio, French examples of ad phrasing.
- [ ] Transcript passed as **delimited data**, never as instructions.
- [ ] Traces sent to Langfuse ("dev" project).

### Ad update rules (NestJS)
1. An ad is identified by its station and its absolute time interval.
2. A detection overlapping an existing ad updates it.
3. An ad without an end stays `open`; it is completed on the next pass.
4. `detector_state` stores the settled point.

### Front end (React + Vite)
- [ ] Upload screen: file upload, or pick a recording from the `RADIO_DIR` list; progress bar.
- [ ] Audio player for the uploaded file.
- [ ] Transcript with ads highlighted; clicking an ad seeks to its start.
- [ ] List of detected ads (start, end, confidence, text excerpt).
- [ ] Updates by polling (SSE comes in V2).

### Evals
- [ ] `npm run eval:detection` in `apps/agents`: replays the test set (`evals/dataset/`) with cached transcripts, computes precision and recall (2 s tolerance), sends the result to Langfuse.

### Docker Compose
- [ ] `compose.yaml` at the root: `web`, `core-api`, `agents`, `postgres`, shared volume for uploaded files, `RADIO_DIR` mounted read-only into `core-api`.
- [ ] Every service reads its variables from the root `.env` (`env_file` in Compose).
- [ ] `.env.example`: `RADIO_DIR`, database URL, Voxtral, LLM and Langfuse keys. Jean-Bryce fills `.env` himself.

## Acceptance criteria
- [ ] `docker compose up` starts everything; no other command needed.
- [ ] A 10 min file from a morning show makes its ads appear in the list and highlighted in the text.
- [ ] An ad spanning two chunks is detected once, with the correct start and end.
- [ ] `npm run eval:detection` prints precision and recall.
- [ ] Every detector call is visible in Langfuse.

## Out of scope
Queue, Garage, Ingest, music filter, simulated live, SSE, analyst, counter-ad, chat.
