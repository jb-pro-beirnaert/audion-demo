# V6 — Quality and robustness

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
Prove this is not a fragile prototype: blocking evals, visible costs, real live mode, load resilience.
Ideal version to apply with.

## Features

### Evals in CI
- [ ] GitHub Actions workflow: every eval on the test set (cached transcripts, no transcription cost).
- [ ] The build fails below the precision and recall thresholds (set after V1).

### Langfuse experiments
- [ ] Voxtral vs Groq on the same audio.
- [ ] Prompt v1 vs v2; small vs large model.
- [ ] Prompt language: English vs French instructions, on the same test set.
- [ ] Results viewable side by side in Langfuse.

### Behind the scenes (front end)
- [ ] Precision and recall of the latest eval.
- [ ] Cost per hour of audio, per service and per provider (`cost_events`).
- [ ] Average latency and number of model calls.
- [ ] Links to Langfuse traces.

### Live radio
- [ ] Ingest "live" reader: 1 to 4 stations of choice, in parallel, streams read with ffmpeg (URLs in `stations`).
- [ ] Automatic stop after 1 h; countdown in the front end.
- [ ] Automatic reconnection when a stream drops.

### Load test
- [ ] 4 streams at x100 over a full session: no lost chunk, no unretried error.
- [ ] Results recorded in the README (throughput, latency, cost).

### Security
- [ ] Injection test: a transcript containing "ignore your instructions and…" does not change the agents' behaviour.
- [ ] Check that no agent has a write tool.

### Full reset
- [ ] Session data in the database, Garage files, BullMQ queues.
- [ ] Langfuse traces of the session (API, batches of 1,000), in the "demo" project.
- [ ] Kept: recordings, transcription cache, fictional brands, audit log.

### README
- [ ] One-command startup, environment variables.
- [ ] Architecture diagram and technical choices.
- [ ] Evals: method, test set, results.
- [ ] Measured costs.

## Acceptance criteria
- [ ] A detection regression fails the CI.
- [ ] One hour of live mode on 4 stations ends on its own, without errors.
- [ ] After a reset, the demo restarts from an empty state in under a minute.
- [ ] The README lets a stranger run the demo.
