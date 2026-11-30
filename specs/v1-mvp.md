# V1 — End-to-end MVP

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
The full path in its simplest form: **"I drop an audio file, and the ads show up."**

## Services in this version
`web`, `core-api`, `agents`, `postgres` — all started by `docker compose up` from this version on.
No Ingest, Garage, Redis or classifier yet.

## Service creation (by Jean-Bryce)
- [x] `apps/web`: `npm create vite@latest web -- --template react-ts`
- [x] `apps/core-api`: `npx @nestjs/cli new core-api`
- [x] `apps/agents`: `npm create mastra@latest agents`
- [x] Choose the ORM (open question) before the first migration

Claude Code then works inside these existing services.

## Features

### Core API (NestJS)
- [x] `POST /uploads`: receives an audio file, stores it in a shared Docker volume, creates a `demo_session` (mode `upload`).
- [x] `GET /recordings`: lists the recordings found on disk under `RADIO_DIR` (date, station, file); `POST /recordings/process`: processes a chosen recording the same way as an upload (mode `recordings`, no simulated clock yet).
- [x] Simple chunking into 30 s chunks with a 2 s overlap (ffmpeg), no queue.
- [x] Voxtral transcription of each chunk; words stored in `transcript_words` in **absolute time**; overlap duplicates removed (cut in the middle of the 2 s).
- [x] `TranscriptionProvider` interface (single implementation: Voxtral).
- [x] After each transcribed chunk: call the Mastra detection workflow with the text window (see Detection).
- [x] Callback `POST /agents/detections`: applies the ad update rules.
- [x] `GET /sessions/:id/transcript` and `GET /sessions/:id/ads` for the front end.
- [x] `GET /sessions/:id/audio`: serves the uploaded file for playback.
- [x] Usage recorded in `cost_events`.

### Detection (Mastra)
- [x] Detector agent with a validated structured output: ads seen (start, end or "not seen yet", confidence, cues) + settled point.
- [x] Sliding window: from the last settled point minus 20 to 30 s, or from the start of an open ad.
- [x] Prompt: English instructions, states the input is French radio, French examples of ad phrasing.
- [x] Transcript passed as **delimited data**, never as instructions.
- [x] Traces sent to Langfuse ("dev" project).

### Ad update rules (NestJS)
1. An ad is identified by its station and its absolute time interval.
2. A detection overlapping an existing ad updates it.
3. An ad without an end stays `open`; it is completed on the next pass.
4. `detector_state` stores the settled point.

### Front end (React + Vite)
- [x] Upload screen: file upload, or pick a recording from the `RADIO_DIR` list; progress bar.
- [x] Audio player for the uploaded file.
- [x] Transcript with ads highlighted; clicking an ad seeks to its start.
- [x] List of detected ads (start, end, confidence, text excerpt).
- [x] Updates by polling (SSE comes in V2).

### Evals
- [x] `npm run eval:detection` in `apps/agents`: replays the test set (`evals/dataset/`) with cached transcripts, computes precision and recall (2 s tolerance), sends the result to Langfuse.

### Docker Compose
- [x] `compose.yaml` at the root: `web`, `core-api`, `agents`, `postgres`, shared volume for uploaded files, `RADIO_DIR` mounted read-only into `core-api`.
- [x] Every service reads its variables from the root `.env` (`env_file` in Compose).
- [x] `.env.example`: `RADIO_DIR`, database URL, Voxtral, LLM and Langfuse keys. Jean-Bryce fills `.env` himself.

## Decisions taken at the start of V1
- **ORM**: Prisma 7 (`7.10.1`, pinned; Prisma 8 was still a release candidate), PostgreSQL driver adapter.
- **Detector model**: `gpt-6-luna` (best V0 result), through Mastra's model router; model id, base URL and key come from `DETECTOR_MODEL`, `LLM_BASE_URL`, `LLM_API_KEY`.
- **User interface**: bilingual, French and English, switchable in the page (French by default). Audio-derived text stays in French.
- **Compose runs in dev mode**: sources mounted, hot reload (`start:dev`, `vite`, `mastra dev`). Production images come later (V6).
- **Mastra scaffold cleaned**: example agent, tools, memory and Mastra platform export removed; LibSQL file storage kept for workflow state; traces go to Langfuse only.
- **NestJS → Mastra**: NestJS creates and starts an `ad-detection` workflow run over Mastra's HTTP API without waiting; the workflow's last step posts the result to `POST /agents/detections`.
- **Transcription calls**: plain `fetch` to the Mistral API, as in V0 (the Mistral SDK is not used).
- **V1 detector output**: no brand or sector yet (analysis is V3); each ad comes with cues the detector relied on.

## Acceptance criteria
- [x] `docker compose up` starts everything; no other command needed.
- [ ] A 10 min file from a morning show makes its ads appear in the list and highlighted in the text.
- [x] An ad spanning two chunks is detected once, with the correct start and end.
- [x] `npm run eval:detection` prints precision and recall.
- [ ] Every detector call is visible in Langfuse.

## Out of scope
Queue, Garage, Ingest, music filter, simulated live, SSE, analyst, counter-ad, chat.
