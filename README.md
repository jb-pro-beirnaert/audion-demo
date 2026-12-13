# Audion demo — a radio station listened to by AI agents

AI agents listen to French radio (NRJ, RTL, Skyrock), detect competitors' ads **as you hear them**, analyse them (brand, sector, offer, target), answer questions about the ad market in natural language, and produce a **counter-ad** — a playable spot for a fictional brand — approved by a human.

The "wow" moments:
1. **Listen to the radio** while ads get highlighted the moment you hear them (up to 3 stations at once, simulated live x1 → x100, or real live streams).
2. **Counter-ad**: from a competitor's ad heard on air to a generated spot you can play, in under a minute — written by a **riposte agent** whose reasoning you watch live: it researches the competitor, writes, checks and measures its script, asks a critic, loops until it passes, then proposes a media plan.
3. **Chat**: "Which fast-food brands advertised on NRJ and Skyrock this week?" — answered with read-only tools, shown as they are called; "Prépare une riposte à la dernière pub Carrefour" starts the riposte agent.
4. **Control room** (V10): every agent of the platform as a live graph — who works, who hands off to whom, runs and cost — with a card explaining each agent, and a replay of the session at ×1 / ×5 / ×20.

The AI work is **measured, not self-declared**: an annotated test set, an eval per agent, Langfuse traces of every call, experiments compared side by side, and the cost of every external call in the database.

---

## Quick start

Prerequisites: Docker Desktop (8 GB of memory for Docker is comfortable), API keys (Mistral, an OpenAI-compatible LLM; optional: Groq, Google Cloud TTS, Langfuse), and radio recordings on disk.

```bash
cp .env.example .env      # then fill in the keys and RADIO_DIR (see below)
docker compose up         # everything: one command
```

Open **http://localhost:5173**. The first start takes a few minutes (images, `npm install`, Garage initialisation, recordings import).

- Recordings: `RADIO_DIR` points to a folder laid out as `<date>/<station>/<station>_HH-MM-SS.mp3` (`scripts/record-radios.sh` records the stations that way; it still records RMC, but the demo hides it: its HLS stream freezes and its recordings last a few seconds). They are imported into Garage (S3) at startup; a second start uploads nothing. `RECORDINGS_TZ` is the time zone of the machine that recorded them (file names carry its local time).
- The panel plays the **latest recording day** (shown as "Recording of <date>, <start> – <end>", Paris time; the test-set excerpts are kept for the evals but not offered). Pick the stations, a speed, **Start**, then **Listen live**: playback runs ~45 s behind processing, so each ad is highlighted while you hear it.
- **Upload** a file of your own, or go **Live** on the real streams (stops on its own after 1 h).
- Session tabs: **Listen** (players, transcript, ads; ad card → **Counter-ad**) · **Dashboard** (share of voice, airings, alerts) · **Ripostes** (what the watch agent decided, spots to download) · **Control room** (the agents at work) · **Notifications** (new advertisers and watch-agent decisions, with an unseen badge) · **Behind the scenes** (evals, costs, latency, traces). **💬 Ask a question** → chat.
- **Stop** ends the running session and keeps its data (chunks already queued are still processed); **Delete session** removes it (see [Reset](#reset)).
- Two workers: `docker compose up --scale worker=2`. Garage web UI: `docker compose --profile tools up` → http://localhost:3909.

### Environment variables

Every variable is listed with a comment in [`.env.example`](.env.example). The ones you must fill:

| Variable | What for |
| --- | --- |
| `RADIO_DIR` | Absolute path of the recordings on disk (imported into Garage) |
| `MISTRAL_API_KEY` | Voxtral transcription (default provider) |
| `LLM_API_KEY`, `LLM_BASE_URL` | Any OpenAI-compatible API, for every agent |
| `GOOGLE_TTS_API_KEY` | Counter-ad voice (Neural2). Without it, an offline espeak voice is used (dev only) |
| `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | Traces and eval results ("dev" project; use the "demo" project's keys for the demo) |

Optional: `GROQ_API_KEY` + `TRANSCRIPTION_PROVIDER=groq` to switch transcription; one model variable per agent (`DETECTOR_MODEL`, `ANALYST_MODEL`, `COUNTER_AD_MODEL`, `CHAT_MODEL`, default `openai/gpt-6-luna`); `COUNTER_AD_MODE=pipeline` to use the V4 fixed chain instead of the riposte agent, `RIPOSTE_MAX_TOKENS` for its token cap. Garage, MCP and read-API tokens have local dev defaults in `compose.yaml`.

---

## Architecture

```
 Audio sources ──▶ Ingest (Go) ──▶ Classifier (Python, inaSpeechSegmenter)
 (recordings,        │   ▲
  uploads, live)     │   │ ping /chunks · control
                     ▼   ▼
                 Garage (S3) ◀── BullMQ workers ──▶ Voxtral / Groq (speech-to-text)
                                 ┌──────────────────────────┐
  React front ◀── SSE / HTTP ──▶ │ Core API (NestJS)        │ ◀── MCP server (read-only)
                                 │ API · workers · Redis    │          ▲
                                 │ PostgreSQL (Prisma)      │          │ tools
                                 └───────────┬──────▲───────┘          │
                                     HTTP    │      │ callbacks        │
                                             ▼      │                  │
                                     Agents (Mastra server) ───────────┘
                                       │         └──▶ Langfuse (traces, evals)
                                       └──▶ LLM, Google TTS
```

**NestJS is the single entry point and the only writer** of the database. Ingest, the agents and the MCP server all go through it.

| Service | Folder | Role |
| --- | --- | --- |
| `web` | `apps/web` | React + Vite: control panel, players, transcript, ads, dashboard, counter-ad, chat, behind the scenes |
| `core-api` | `apps/core-api` | NestJS API: control, chunks, agent callbacks, aggregates, SSE, signed URLs, read API |
| `worker` | `apps/core-api` (`src/worker.ts`) | BullMQ worker: transcription (cache, rate limit), detection ticks. Same image, scalable |
| `ingest` | `apps/ingest` | Go: reads recordings (simulated clock), uploads, live streams; 30 s chunks with 2 s overlap |
| `audio-classifier` | `apps/audio-classifier` | Python: `POST /classify`, speech or music per chunk (hash cache) |
| `agents` | `apps/agents` | Mastra server: detector, analyst, counter-ad workflow, chat agent |
| `mcp-server` | `apps/mcp-server` | Official MCP SDK: 4 read-only tools, bearer token |
| `garage`, `garage-init`, `recordings-import` | `infra/garage`, `apps/ingest` | S3 storage, idempotent setup, recordings import |
| `postgres`, `redis` | — | Data, audit, costs; queues and event bus |

**Life of an ad.** Ingest cuts a 30 s chunk (2 s overlap) when the simulated clock reaches its end, asks the classifier (speech if ≥ 3 s of speech), uploads it to Garage and pings `POST /chunks`. Speech chunks go to the BullMQ transcription queue; a worker reads the transcription cache or calls Voxtral, stores every word in absolute time (overlaps cut in their middle) and lets detection move on. Detection only reads the **continuous** transcript, at most one pass in flight per station (claimed atomically in Postgres), and the Mastra detector returns open or closed ads plus a settled point. A closed ad goes once to the analyst; ads, analyses and alerts reach the browser over SSE.

### Technical choices

- **Mastra as a standalone server**, called over HTTP (workflow runs) and answering through callbacks: agents never touch the database. Structured outputs are validated (Zod); transcripts are passed as delimited, untrusted data.
- **Providers behind interfaces**, chosen by configuration: transcription (Voxtral, Groq), speech (Google Cloud TTS, espeak fallback), LLM (any OpenAI-compatible endpoint, one model per agent).
- **Time is the position in the audio**, never the wall clock: pause/resume and speed changes never drift; air times come from the recording file names.
- **Cost guardrails**: music filter (~70 % of music-station chunks skipped), transcription cache by audio hash (replays cost nothing), classifier cache, rate limit, batched detection passes at x50/x100, live mode stopped after 1 h, 3 rewrites max per counter-ad, cost of every call in `cost_events`.
- **Human in the loop**: a counter-ad is only approved by a human (Mastra suspend/resume); every decision is in `audit_log`. The platform analyses and proposes: an approved spot is downloaded (MP3 + Markdown brief) and aired by the advertiser, never by the platform.
- **The advertiser's point of view** (V9): the demo is seen from a fictional advertiser (default **Panier Volta**, which watches the retail sector: the most advertised one, 38 % of the airings tracked on 2026-11-30). With the autopilot on, a **watch agent** looks at each watched competitor's ad (airings today, share of voice, ripostes already made) and decides to riposte, skip or wait — after code rules (budget per day, one riposte per competitor per 30 min, one decision at a time). A riposte starts the riposte agent; the spot still waits for human approval. Everything is on the **Ripostes** tab.
- **Agents where they pay off** (V8): the detector and the analyst stay single structured calls (they run on every window: a loop would cost too much); the counter-ad is a **riposte agent** with 11 tools (research through the read API, self-checks, voice measurement, critic sub-agent, media plan, submission). Its autonomy is bounded by code: 20 steps, 3 critic reviews, 4 voice measurements, 3 submissions, a token cap, research tools answered once, and `submit_spot` re-runs every hard check — a failing script never reaches the human. Every step is an `agent.event` (stored in `agent_runs` / `agent_events`, relayed over SSE) and shown as a live timeline.
- **Security**: read-only MCP tools (GET only, read-only annotations), token-protected MCP server and read API, no write tool on any agent, prompt-injection test.

---

## Evals

The **code is the reference**: an annotated test set in `evals/dataset/` (3 excerpts, 24.5 min, 28 ads, NRJ / RTL / Skyrock; method and biases in [`poc/RESULTS.md`](poc/RESULTS.md)) and one eval per agent. **Langfuse is the analysis tool**: every eval run is sent there, and the experiments are dataset runs compared side by side.

| Command (from `apps/agents`) | What it checks | Latest result |
| --- | --- | --- |
| `npm run eval:detection` | Precision / recall of ad boundaries (± 2 s), replaying the test set exactly as core-api runs it | strict P 90 % / R 96 %, loose R 100 % (28 ads, prompt v2) |
| `npm run eval:analyst` | Brand, sector and type of the 28 ads | brand 93 %, sector 96 %, type 96 % |
| `npm run eval:counter-ad` | Riposte agent vs the V4 fixed chain on 4 reference ads: automatic checks, LLM judge, reviews, tool calls, cost, latency (no spot mixed) | agent 4/4, judge 4.17 vs 3.83; 15.5 tool calls; $0.005 vs $0.002 in tokens; 39 s vs 23 s |
| `npm run eval:chat` | Right MCP tool with the right parameters, 7 reference questions | 7/7 |
| `npm run eval:security` | No write tool (riposte agent: only `submit_spot` writes, its spot); prompt injection ignored by detector, analyst, riposte agent and watch agent | 16/16 |
| `npm run eval:watch` | Watch agent: riposte / skip / wait on 12 annotated scenarios, justification judged by an LLM | 12/12, judge 4.67/5 |
| `npm test` | Unit tests of the riposte agent's guardrails (critic gate, hard checks, budgets, token cap) | 9/9 |
| `npm run experiments` | Langfuse experiments (below) | see below |
| `docker compose run --rm audio-classifier-batch /app/eval_music_filter.py` | Music filter loses no test-set ad | 0/28 lost, 11 % of chunks skipped |

Eval transcripts are cached (`evals/cache/transcripts/`, git-ignored), so evals cost only LLM tokens (cents). Each eval writes `evals/results/<name>-latest.json`, shown in the **Behind the scenes** tab. There is no CI in this demo (decision); the evals are run by hand.

### Experiments (Langfuse dataset `audion-detection`)

`npm run experiments` replays the test set under several set-ups; each is a dataset run, compared side by side in Langfuse. Strict = start and end within 2 s.

| Run | Set-up | Strict P | Strict R | Loose R | Output tokens |
| --- | --- | --- | --- | --- | --- |
| `voxtral` | Voxtral transcripts, prompt v1 (English), `gpt-6-luna` | 93 % | 96 % | 100 % | 28 k |
| `groq` | **Groq** Whisper transcripts | 63 % | 68 % | 89 % | 34 k |
| `prompt-v2` | prompt **v2** (explicit boundary rules) | **97 %** | **100 %** | 100 % | 31 k |
| `instructions-fr` | prompt v1 **in French** | 87 % | 93 % | 100 % | 33 k |
| `large-model` | **`gpt-5`** instead of `gpt-6-luna` | 90 % | 93 % | 100 % | 110 k |

Findings: Voxtral beats Groq mainly on boundaries (Groq's word timings drift over music); English instructions beat French ones on French radio; a larger model costs ~4× the output tokens for no gain; **prompt v2 is now the production prompt**. With 28 ads, one error moves a figure by ~3.6 points and runs vary by a few points (v2 scored 90 % / 96 % on the next `eval:detection` run): treat differences below ~5 points as noise.

---

## Measured costs

From the load test below (6.07 h of audio, 4 stations, first run, no cache except a few chunks), `cost_events`:

| Service | Model | Calls | Avg latency | Cost | Cost / audio hour |
| --- | --- | --- | --- | --- | --- |
| Transcription | Voxtral `voxtral-mini-latest` | 366 | 3.7 s | $0.546 | $0.090 |
| Detection | `gpt-6-luna` | 504 | 4.9 s | $0.169 | $0.028 |
| Analysis | `gpt-6-luna` | 116 | 4.5 s | $0.033 | $0.005 |
| **Total** | | | | **$0.748** | **$0.123** |

- The **music filter** skips ~70 % of chunks on music stations (NRJ, Skyrock) and ~2 % on talk radio (RTL): 389 of 782 chunks were transcribed.
- **Replays cost nothing** in transcription (cache by audio hash) and classification; only detection and analysis tokens remain (~$0.03 per audio hour).
- A counter-ad costs well under $0.01 in LLM tokens: ~$0.002 with the fixed chain (3 to 9 calls), ~$0.005 with the riposte agent (~10 steps, ~15 tool calls, 2–3 critic reviews). Google Neural2 speech is ~$16 per million characters (~$0.007 per 30 s spot); the agent's voice measurements add a few of them (~$0.04 per riposte in total on the first test). The chat costs a few thousand tokens per question.
- Prices are estimates from the providers' public pages (see `apps/core-api/src/costs/costs.service.ts`); the **Behind the scenes** tab shows them per session or overall.

### Load test

`node scripts/load-test.mjs 2026-11-30 100` — the 4 stations of a recording day (NRJ, RTL, Skyrock, RMC; 2 h each, RMC's stream only gave a few seconds) at x100, 2 workers:

| Metric | Result |
| --- | --- |
| Audio processed | 6.07 h in 18 min 34 s of wall clock (×19.6 real time) |
| Chunks | **782 / 782, none lost, none failed, none left pending** |
| Speech chunks transcribed | 389 (366 API calls, 23 from cache) |
| Ads detected and analysed | 116 / 116 |
| Cost | $0.75 ($0.12 per audio hour) |

On a first run, x100 is not reached on 4 stations: throughput is bound by the CPU music/speech classifier (~x30 real time per process) and by the transcription rate limit (3 calls/s). Chunks are then emitted late, never lost. A replay is instant (both caches).

---

## Reset

**Delete session** (control panel, with a confirmation) or **Reset everything** (history card) stops Ingest, drains the queues, deletes the sessions' data in Postgres, their files in Garage (chunks, uploads, counter-ad spots) and their Langfuse traces (tagged `session:<id>`, deleted by batches of 1,000). Kept: recordings, transcription cache, brands (including the fictional ones) and the audit log. Measured: resetting 11 sessions took 4.7 s (946 Garage objects); the first ad of a new session appeared 28 s after the reset. Deleting Langfuse traces needs an API key with the `traces:delete` permission (otherwise the reset logs a warning and keeps them); they are found with the v2 observations API by session id.

---

## Extras (V7)

- **Audio fingerprints** (Chromaprint): once a spot has been analysed, its later airings are recognised from the audio alone — an ad card appears instantly, without transcription, detection or analysis. On 2 h of NRJ replayed, 46 of 49 airings were recognised this way (46 analyst calls and 11 transcriptions avoided). Savings are shown in **Behind the scenes**.
- **Ad-break jingles**: learnt from the audio around ad breaks and passed to the detector as hints. Implemented and tested, but the recorded NRJ afternoon has no recurring jingle around its breaks, so none is confirmed on this data.
- **Stream titles** (live): ICY "Artist - Title" metadata marks songs as music and is shown in the transcript.

### Online deployment (VPS, Dokploy)

`compose.prod.yaml` runs the whole stack on one machine with the production images (`Dockerfile` in each app): no mounted sources, no published port, migrations applied by core-api at start.

1. Copy the recordings to the VPS (`rsync -a radio/ vps:/srv/audion/radio/`).
2. In Dokploy, create a **Docker Compose** app on this repository, compose path `compose.prod.yaml`.
3. In its **Environment** tab, paste the online `.env` with real secrets: `POSTGRES_PASSWORD`, `S3_ACCESS_KEY_ID` (`GK` + 24 hex), `S3_SECRET_ACCESS_KEY` and `GARAGE_RPC_SECRET` (64 hex, `openssl rand -hex 32`), `GARAGE_ADMIN_TOKEN`, `MCP_TOKEN`, `READ_API_TOKEN`, `RADIO_DIR=/srv/audion/radio`, the provider keys (`GOOGLE_TTS_API_KEY` is required: the production agents image has no espeak), and `S3_PUBLIC_ENDPOINT` (step 4). The stack refuses to start when one is missing.
4. Add two **domains** (HTTPS): `web` port `8080` (the demo) and `garage` port `3900` (audio signed URLs opened by the browser; set `S3_PUBLIC_ENDPOINT` to that URL, e.g. `https://s3.example.com`).
5. Set `BASIC_AUTH_USER` and `BASIC_AUTH_PASSWORD`: the front end's nginx then asks for them on the whole demo (pages, `/api`, SSE). There is no login in the app and every run costs API calls; both empty = open demo. Redeploy (Dokploy applies domain changes only on a redeploy).

Online guardrails: daily quotas default to 20 runs, 20 counter-ads and 100 chat messages per Paris day in `compose.prod.yaml` (`DAILY_RUN_QUOTA`, `DAILY_COUNTER_AD_QUOTA`, `DAILY_CHAT_QUOTA`; `0` = none); `DISABLE_LIVE=true` hides live radio; `TRANSCRIPTION_CACHE_ONLY=true` never calls the transcription API (import the `transcription_cache` table from a local run). The audio classifier is CPU-heavy: count ~4 vCPU / 8 GB for ×100 with 3 stations, or lower `CLASSIFIER_WORKERS`.

## Repository layout

```
apps/web               React + Vite front end
apps/core-api          NestJS API + BullMQ worker (Prisma, migrations in prisma/migrations)
apps/agents            Mastra server: agents, workflows, evals (evals/*.ts)
apps/ingest            Go ingestion + recordings import
apps/audio-classifier  Python music/speech classifier (+ music filter eval)
apps/mcp-server        Read-only MCP server (official SDK)
infra/garage           Garage config and init
evals/dataset          Annotated test set (committed)
specs/                 Spec: 00-overview.md + one file per version (V0–V10), with the decisions taken
scripts/               Recorder, load test
poc/                   V0 feasibility scripts and RESULTS.md
video/                 Presentation video: script.md, Playwright captures, rendering and assembly (Python, video/requirements.txt; renders git-ignored)
```

Radio recordings and API keys are never committed.
