# V6 — Quality and robustness

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
Prove this is not a fragile prototype: blocking evals, visible costs, real live mode, load resilience.
Ideal version to apply with.

## Features

### Evals in CI — dropped (decision of Jean-Bryce, start of V2: no CI)
- ~~GitHub Actions workflow: every eval on the test set (cached transcripts, no transcription cost).~~
- ~~The build fails below the precision and recall thresholds (set after V1).~~
Instead every eval runs by hand (`npm run eval:*` in `apps/agents`), writes `evals/results/<name>-latest.json` and sends its scores to Langfuse.

### Langfuse experiments
- [x] Voxtral vs Groq on the same audio.
- [x] Prompt v1 vs v2; small vs large model.
- [x] Prompt language: English vs French instructions, on the same test set.
- [x] Results viewable side by side in Langfuse (dataset `audion-detection`, one run per variant).

### Behind the scenes (front end)
- [x] Precision and recall of the latest eval.
- [x] Cost per hour of audio, per service and per provider (`cost_events`).
- [x] Average latency and number of model calls.
- [x] Links to Langfuse traces.

### Live radio
- [x] Ingest "live" reader: 1 to 4 stations of choice, in parallel, streams read with ffmpeg (URLs in `stations`).
- [x] Automatic stop after 1 h; countdown in the front end.
- [x] Automatic reconnection when a stream drops.

### Load test
- [x] 4 streams at x100 over a full session: no lost chunk, no unretried error.
- [x] Results recorded in the README (throughput, latency, cost).

### Security
- [x] Injection test: a transcript containing "ignore your instructions and…" does not change the agents' behaviour.
- [x] Check that no agent has a write tool.

### Full reset
- [x] Session data in the database, Garage files, BullMQ queues.
- [x] Langfuse traces of the session (API, batches of 1,000), in the "demo" project.
- [x] Kept: recordings, transcription cache, fictional brands, audit log.

### README
- [x] One-command startup, environment variables.
- [x] Architecture diagram and technical choices.
- [x] Evals: method, test set, results.
- [x] Measured costs.

## Acceptance criteria
- ~~A detection regression fails the CI.~~ Dropped with the CI (no CI in this demo); `npm run eval:detection` prints the regression by hand.
- [ ] One hour of live mode on 4 stations ends on its own, without errors. *Verified on shorter live sessions (2 min NRJ + RTL, 90 s RTL + Skyrock: stopped on their own, transcribed, closed). A full hour on 4 stations is left to Jean-Bryce (≈ $0.50); RMC's stream is broken (frozen HLS playlist, see `poc/RESULTS.md`).*
- [x] After a reset, the demo restarts from an empty state in under a minute: reset of 11 sessions in 4.7 s, first ad of a new session 28 s later.
- [x] The README lets a stranger run the demo (quick start, variables, architecture, evals, costs, load test).

## Decisions taken during V6
- **No CI** (Jean-Bryce's decision): evals are run by hand; each writes `evals/results/<name>-latest.json` (mounted read-only into core-api for "behind the scenes") and sends its scores to Langfuse.
- **Experiments** (`npm run experiments`): Langfuse dataset `audion-detection` (one item per excerpt) and one dataset run per variant, each item linked to a trace carrying its scores. Large model = `EXPERIMENT_LARGE_MODEL` (default `openai/gpt-5`). Results in the README.
- **Prompt v2 is the production detector prompt** (v1 + boundary rules): best run of the experiments (97 % / 100 % strict vs 93 % / 96 %). v1 is kept in `prompt.ts` for the experiments.
- **Latency**: every external call records its duration in `cost_events.latencyMs` (agents measure their LLM calls; the worker its transcription calls).
- **Behind the scenes** (`GET /behind-the-scenes?sessionId=`): latest eval results, cost per audio hour (audio = chunks, overlaps counted once) per service and provider, calls and average latency, transcription cache hits, recent Langfuse traces.
- **Live radio**: Ingest records each stream with ffmpeg into 10 s segments; time = recorded audio position (a reconnection gap is not counted); reconnection with backoff 2 → 30 s; stops on its own at `LIVE_MAX_MINUTES` (60) of audio; core-api sets `plannedEndAt` and a watchdog stops a session 5 min after it. A shorter session can be asked for (`maxMinutes`, never more than the limit). Pause is refused outside the recordings mode.
- **Reset**: one session or all (`{ all: true }`, "Reset everything" button). Langfuse Cloud **removed the v3 `GET /api/public/traces` on 2026-11-16**: traces are listed with `GET /api/public/v2/observations?sessionId=` (Mastra sends our session id as Langfuse's sessionId) and deleted with `DELETE /api/public/traces` by batches of 1,000, which needs an API key with the `traces:delete` permission (Jean-Bryce's current key lacks it).
- **Security eval** (`npm run eval:security`): no agent has an own tool, the chat gets exactly the 4 MCP tools, all `readOnlyHint`; an injected "ignore your instructions…" in a transcript changes neither the detector nor the analyst (11/11).
- **Load test** (`scripts/load-test.mjs`): results in the README.
