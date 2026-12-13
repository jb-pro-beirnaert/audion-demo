# Audion demo — Overview

Reference spec for the project. Each version has its own detailed file (see § 12).
Precedence: this file sets the general rules, architecture and data model; a version file is authoritative for that version's scope and acceptance criteria.

---

## 1. Goal

A radio station listened to by AI agents that detect competitors' ads live and produce a counter-ad.
The demo supports a job application at Audion (audio adtech, pivoting to competitive ad intelligence and a suite of AI agents).

It must prove:
- a clean microservice architecture with AI agents under realistic conditions (volume, controlled costs, validated outputs);
- measured AI work (evals, traces, costs), not self-declared AI;
- domain understanding (radio, ad breaks, share of voice, spot production).

The three "wow" moments:
1. listening to the radio while ads get highlighted the moment you hear them;
2. the counter-ad: from a competitor's ad heard on air to a generated spot you can play;
3. the chat: asking questions about the ad market in natural language.

Out of scope: the presentation video and the application itself; connecting Claude Desktop.

---

## 2. Working rules (mandatory)

### Service creation
A service built on a framework with an official scaffolding command (`npm create …`, `npx @nestjs/cli new`, a framework CLI…) is created by Jean-Bryce with that command. **Claude Code never recreates such a service file by file.**

**Exception**: a service with no framework and no known scaffolding command (plain Go, plain Python, plain TypeScript scripts, Dockerfile-only service) may be initialized by Claude Code itself, using the language's basic tooling when it exists (`go mod init`, `npm init`, `uv init`…). The rules on dependencies and CLI-generated files below still apply.

| Service | Folder | Created by | Creation command |
| --- | --- | --- | --- |
| Front end | `apps/web` | Jean-Bryce | `npm create vite@latest` (React + TypeScript) |
| Core API + worker | `apps/core-api` | Jean-Bryce | `npx @nestjs/cli new` |
| Agents | `apps/agents` | Jean-Bryce | `npm create mastra@latest` (full framework) |
| MCP server | `apps/mcp-server` | Claude Code | `npm init` (official MCP SDK, plain TypeScript, decided in V5) |
| Ingest | `apps/ingest` | Claude Code | `go mod init` |
| Audio classifier | `apps/audio-classifier` | Claude Code | Dockerfile + `requirements.txt` (Python 3.12, inaSpeechSegmenter) |
| V0 scripts | `poc` | Claude Code | `npm init` (TypeScript, run with Node's type stripping) |

Internal pieces also go through the CLI when one exists: `nest g module|service|controller`, `npm install`, ORM-generated migrations.

### Claude Code's role
- It works **inside an already created service**: business logic, tests, configuration. It may itself initialize the services covered by the exception above.
- Before adding a framework-based service, it **stops and gives the scaffolding command** to run. NestJS modules, dependencies and migrations it adds itself, through the CLI.
- It does not modify CLI-generated files without a reason, and says so when it does.
- It implements **only the current version**. It may prepare an interface for later, never implement it.
- Any decision not covered by the spec is first submitted to Jean-Bryce.

### Language conventions
- Code, identifiers, comments, specs, commit messages: **English**.
- Audio content is always **French**.
- Prompts: instructions in English; each prompt states that the input is French radio; domain examples and phrases quoted in French as heard.
- Structured outputs: fixed values in English (`spot`, `host_read`, `open`, `closed`); free text (message, offer, script) in French.
- Counter-ad scripts are written in French.
- User interface language: French (see Open questions).

### Other conventions
- Every external provider (transcription, LLM, text-to-speech) sits behind an interface, selected by configuration.
- Radio recordings are never committed (copyrighted content). In V0 and V1 they are read straight from disk, through the `RADIO_DIR` environment variable (absolute path). From V2 they are imported into the Garage `recordings` bucket, and every service reads them from Garage only.

### Environment variables
- Every environment variable lives in `.env` at the repository root (never committed). **Claude Code has no access to `.env`**: it must not read, write or print it.
- `.env.example` is committed and readable by Claude Code. It lists every variable with a placeholder value and a one-line comment.
- When Claude Code adds, renames or removes a variable, it updates `.env.example` and **tells Jean-Bryce** which line to add or change in `.env` himself.
- Code fails fast at startup with a clear message when a required variable is missing.

### Mastra as a full framework
Mastra runs as a **standalone server** (agents, workflows, evals, dev server). NestJS calls it over HTTP and receives its results through HTTP callbacks. Mastra is not imported as a library into NestJS.

---

## 3. Stack

| Topic | Choice |
| --- | --- |
| Front end | React + Vite, TypeScript |
| Core API | NestJS, TypeScript |
| Queue | BullMQ + Redis |
| Database | PostgreSQL (ORM: Prisma) |
| Audio storage | Garage (S3-compatible, standard S3 SDK) |
| Ingestion | Go |
| Music / speech classifier | Python, inaSpeechSegmenter |
| Agents | Mastra (full framework) |
| Transcription | Voxtral (Mistral) by default, Groq as an alternative |
| Text-to-speech | Google Cloud TTS (Neural2 / WaveNet, SSML) |
| Tracing | Langfuse cloud, "dev" and "demo" projects |
| Real time to the front end | SSE |
| Startup | Docker Compose, a single command, from V1 (audio classifier alone from V0) |

---

## 4. Architecture

```
 Audio sources ──▶ Ingest (Go) ──▶ Classifier (Python)
                     │   ▲
            uploads  │   │ ping /chunks · control
                     ▼   ▼
                 Garage (S3) ◀── BullMQ worker ──▶ AI models (STT)
                                 ┌──────────────────────────┐
  React front ◀── SSE / HTTP ──▶ │ Core API                 │ ◀── MCP server (read-only)
                                 │ NestJS · Worker · Redis  │          ▲
                                 │ PostgreSQL               │          │ tools
                                 └───────────┬──────▲───────┘          │
                                     HTTP    │      │ callbacks        │
                                             ▼      │                  │
                                     Agents (Mastra) ──────────────────┘
                                       │         └──▶ Langfuse (traces)
                                       └──▶ AI models (LLM, Google TTS)
```

Principle: **NestJS is the single entry point and the source of truth.** Ingest, the agents and the MCP server all go through it; only NestJS and its worker write to the database.

| Service | Role | Arrives in |
| --- | --- | --- |
| Front end | Demo control, listening, ads, dashboard, counter-ad, chat, behind the scenes | V1 |
| Core API — NestJS | Entry point, Ingest control, SSE, signed URLs, agent callbacks, aggregates | V1 |
| Core API — BullMQ worker | Transcription, cache, rate limiting, triggering detection. Same NestJS project as the API (`apps/core-api`), second entry point `worker.ts` without HTTP server, run in its own container | V2 |
| Redis | Job queues | V2 |
| PostgreSQL | Data, audit, costs | V1 |
| Ingest | Reads the 3 sources, 30 s chunking, Garage upload, ping to NestJS | V2 |
| Audio classifier | Music or speech, per chunk | V0 (batch command in Compose) / V2 (`POST /classify`) |
| Garage | Radio recordings, chunks, uploaded files, spots | V2 |
| Recordings import | One-shot container: copies new files from `RADIO_DIR` into the `recordings` bucket at startup | V2 |
| Garage UI (optional) | Community web UI to browse Garage buckets, plugged into Garage's admin API; dev tool only, started with the `tools` Compose profile | V2 |
| Agents | Detector, analyst, counter-ad (riposte agent from V8), watch agent (V9), chat, evals | V1 |
| MCP server | Read tools for the chat agent | V5 |
| AI models | Voxtral / Groq, LLM, Google Cloud TTS | V1 |
| Langfuse | Traces, eval experiments | V1 |

---

## 5. Life of an ad (target architecture, V2+)

1. Ingest reads the source, cuts a 30 s chunk (2 s overlap), asks the classifier: music or speech?
2. Ingest uploads the chunk to Garage and calls `POST /chunks` (path, station, absolute start and end, type).
3. NestJS stores the chunk; if it is speech, it enqueues a transcription job.
4. The worker transcribes, stores every word with its **absolute time**, removes overlap duplicates.
5. The detector rereads a window of the station's continuous text and returns the ads it sees (open or closed).
6. A closed ad goes once to the analyst; the ad card reaches the front end over SSE.

---

## 6. Data model (PostgreSQL)

Everything is attached to a demo session, which makes reset simple. Fields are indicative, to be refined.

| Table | Main content | Arrives in |
| --- | --- | --- |
| `demo_sessions` | mode (recordings, upload, live), stations, speed, state, start, planned end | V1 |
| `stations` | name, stream URL, recording files | V2 |
| `chunks` | session, station, absolute start/end (ms), Garage path, type (speech, music), status | V2 |
| `transcript_words` | session, station, word, absolute start/end (ms), source chunk | V1 |
| `detector_state` | session, station, settled point (ms), last pass | V1 |
| `ads` | session, station, absolute start/end, status (open, closed), confidence, brand, type, message, offer, target, CTA, legal mentions, Langfuse trace id | V1 (detection) / V3 (analysis) |
| `brands` | name, advertiser, sector, first detection, fictional or real | V3 |
| `counter_ads` | target ad, fictional brand, goal, format, angle, tried angles, SSML script, critic notes, spot path, duration, airing recommendation, status, Langfuse trace id | V4 |
| `audit_log` | actor, action, target, date | V4 |
| `agent_runs` | session, agent, parent run, subject, status, steps, tool calls, cost, Langfuse trace id | V8 |
| `agent_events` | run, kind (note, tool_call, tool_result, decision, handoff…), French label, data, date | V8 |
| `watch_decisions` | session, ad, persona, competitor, status (queued, thinking, decided, failed), decision (riposte, skip, wait), source (agent, rule), justification, counter-ad | V9 |
| `transcription_cache` | audio hash, provider, result | V2 |
| `cost_events` | session, service, provider, units, estimated cost | V1 |

---

## 7. Service interactions

HTTP + JSON everywhere, SSE to the front end, BullMQ inside NestJS. Endpoint names are indicative.

| From | To | Exchange | Arrives in |
| --- | --- | --- | --- |
| Front end | NestJS | `POST /uploads` | V1 |
| Front end | NestJS | `POST /demo/start`, `/pause`, `/reset`, `/speed` | V2 |
| NestJS | Ingest | `POST /control/*` | V2 |
| Ingest | Classifier | `POST /classify` | V2 |
| Ingest | NestJS | `POST /chunks` | V2 |
| NestJS | Mastra | detection, analysis, counter-ad, chat workflows | V1+ |
| Mastra | NestJS | callbacks `POST /agents/*` | V1+ |
| Front end | NestJS | `POST /counter-ads/:id/decision` | V4 |
| Mastra | MCP server | MCP protocol | V5 |
| MCP server | NestJS | `GET /read/*` | V5 |
| NestJS | Front end | SSE `/events` | V2 (polling allowed in V1) |
| Front end | Garage | signed URLs (audio, spots) | V2 |

SSE events: `demo.state`, `chunk.ready`, `transcript.words`, `ad.opened`, `ad.closed`, `ad.analyzed`, `alert.new_brand`, `counter_ad.step`, `counter_ad.ready`, `chat.token`, `chat.tool_call`, `agent.event` (V8), `watch.decision` (V9).

---

## 8. Security, costs, reset

**Security**
- Transcripts are **untrusted input**: passed to agents as delimited data, never as instructions; outputs are validated schemas.
- Detection and analysis agents have no write tools; only NestJS writes to the database.
- MCP server is read-only and token-protected.
- A counter-ad is approved only by a human in the front end.

**Cost guardrails**: live mode stops after 1 h; 3 rewrites max per counter-ad; Google Cloud budget alert at €5; spending cap on every API account; transcription cache.

**Session reset**: stop Ingest and drain queues; delete the session's data in the database and in Garage; delete the Langfuse traces (API, batches of 1,000). Kept: radio recordings (`recordings` bucket), transcription cache, fictional brands, audit log. Spot fingerprints learnt from the session's ads are deleted; a reset of every session also deletes all fingerprints and station jingles (V10).

---

## 9. Evals and observability (principles)

- **Code is the reference**: annotated test set (`evals/dataset/`) + Mastra scorers + CI gate.
- **Langfuse is the analysis tool**: traces of every call, side-by-side experiment comparison.
- Every external call records its usage in `cost_events`.

---

## 10. Repository layout

Repository root: `/Users/jeanbrycebeirnaert/Documents/travail/audion/code/audion-demo`

```
audion-demo/
├── CLAUDE.md                  # rules for Claude Code (see § 2)
├── README.md                  # startup, architecture, evals, costs
├── compose.yaml               # all containers
├── .env                       # real values — never committed, never read by Claude Code
├── .env.example               # committed template
├── .gitignore
├── .claude/
│   └── settings.json          # blocks Claude Code from reading/editing .env
├── specs/                     # this spec (00-overview.md + one file per version)
├── apps/
│   ├── web/                   # React + Vite            (V1)
│   ├── core-api/              # NestJS: main.ts (API) + worker.ts (BullMQ worker, V2)
│   ├── agents/                # Mastra                  (V1)
│   ├── ingest/                # Go                      (V2)
│   ├── audio-classifier/      # Python                  (V2)
│   └── mcp-server/            # MCP server              (V5)
├── evals/
│   └── dataset/               # JSON annotations (V0)
├── poc/                       # throwaway V0 scripts
└── scripts/
    └── record-radios.sh
```

Outside the repository: radio recordings on disk, path given by `RADIO_DIR` (read from disk in V0–V1, imported into Garage from V2).

```
/Users/jeanbrycebeirnaert/Documents/travail/audion/
├── radio/                 # recordings on disk (RADIO_DIR), never committed
└── code/
    └── audion-demo/       # the git repository
```

---

## 11. Versions

| Version | File | Demonstrable result |
| --- | --- | --- |
| V0 | [v0-feasibility.md](v0-feasibility.md) | First precision figure, annotated test set |
| V1 | [v1-mvp.md](v1-mvp.md) | "I drop a file, the ads show up" |
| V2 | [v2-target-architecture-simulated-live.md](v2-target-architecture-simulated-live.md) | Radio in simulated live, ads highlighted as you hear them |
| V3 | [v3-analysis-dashboard.md](v3-analysis-dashboard.md) | Who advertises what, where and when |
| V4 | [v4-counter-ad.md](v4-counter-ad.md) | From the ad heard to the spot played |
| V5 | [v5-chat-mcp.md](v5-chat-mcp.md) | Talking to the market |
| V6 | [v6-quality-robustness.md](v6-quality-robustness.md) | Demo ready to send |
| V7 | [v7-bonus.md](v7-bonus.md) | Extras if time allows |
| V8 | [v8-riposte-agent.md](v8-riposte-agent.md) | A tool-using riposte agent whose reasoning is shown live; spot and brief to download |
| V9 | [v9-advertiser-watch.md](v9-advertiser-watch.md) | Seen from Panier Volta: a watch agent decides when to answer a competitor |
| V10 | [v10-control-room.md](v10-control-room.md) | Every agent working at once, live and in replay |

Minimum presentable: V3. Complete demo: V5. Ideal version to apply with: V6.

---

## 12. Open questions

- [x] NestJS ORM: Prisma, TypeORM or Drizzle? → **Prisma** (decided in V1)
- [x] Language models → **`gpt-6-luna` for every agent**, one variable per agent (`DETECTOR_MODEL`, `ANALYST_MODEL`, `COUNTER_AD_MODEL`, `CHAT_MODEL`) to switch one to a stronger model
- [x] Speech threshold for the music filter → **3 s per 30 s chunk** (V0, confirmed by the V2 music filter eval: 0/28 ads lost)
- [ ] Blocking precision and recall thresholds in CI, to set after V1
- [x] MCP server → **official MCP SDK**, plain TypeScript (V5)
- [x] Google voices → **Neural2** (`fr-FR-Neural2-B` by default, `GOOGLE_TTS_VOICE`); background music **generated by ffmpeg** (V4)
- [x] Fictional counter-ad brands → **Crousty Chicken**, **Panier Volta**, **Nébula Mobile** (V4 seed)
- [x] User interface language → **bilingual, French by default** (V1)
