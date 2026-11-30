# V4 — Counter-ad

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
"Wow" moment #2: **from a competitor's ad heard on air to a generated spot you can play, in a few seconds**, with human approval.

## Input
From an ad card: the competitor's ad, the counter-ad brand (**fictional**, e.g. "Crousty Chicken": name, positioning, products, tone), the goal (counter the offer, differentiate, reach the same audience), the format (20 or 30 s), the angles already tried.

## Mastra workflow (a single pause, at the end)
1. **Context** (no AI, through NestJS): transcript and analysis of the ad, competitor history (stations, time slots), sector rules (mandatory health notice for food ads in France, no disparagement in comparative advertising).
2. **Strategist**: generates 3 angles, picks the best one, justifies it; excludes angles already tried.
3. **Copywriter**: SSML script **in French** (pace, pauses, emphasis on the brand); about 2.5 words/s, i.e. ~75 words for 30 s; structure hook, message, offer, call to action, legal notice; voice directions.
4. **Critic**:
   - automatic checks: word count, brand mentioned at least twice, legal notice present, competitor not disparaged;
   - LLM judgement: clarity, hook, consistency with the angle;
   - insufficient score → back to the copywriter with notes, **3 rewrites max**.
5. **Voice**: Google Cloud TTS → MP3; actual duration measured (ffprobe); too long → back to the copywriter; mixed with royalty-free background music (ffmpeg, automatic ducking under the voice); uploaded to Garage (`spots` bucket).
6. **Airing recommendation**: same stations and time slots as the competitor, computed by NestJS.
7. **Pause for human approval.**

Each step sends a callback to NestJS, relayed to the front end over SSE (`counter_ad.step`, `counter_ad.ready`).

## Features

### Agents (Mastra)
- [ ] Counter-ad workflow with suspend and resume.
- [ ] `SpeechProvider` interface (implementation: Google Cloud TTS, Neural2 or WaveNet French voices).
- [ ] Cache: an approved script is synthesised only once.

### Core API (NestJS)
- [ ] `POST /ads/:id/counter-ads`: starts the workflow.
- [ ] `POST /counter-ads/:id/decision`: `approve`, `reject`, `edit` (new text → new speech synthesis); resumes the workflow.
- [ ] `POST /counter-ads/:id/change-angle`: restarts excluding the angles already tried.
- [ ] `counter_ads` and `audit_log` tables; every decision is logged.
- [ ] Seeded fictional brands.

### Front end
- [ ] Counter-ad form from the ad card: fictional brand, goal, format.
- [ ] Workflow steps shown live; chosen angle and its justification; "Change angle" button.
- [ ] Script, critic notes, spot player, voice settings (speed, pitch).
- [ ] Approve, reject, edit the text; airing recommendation.

### Evals
- [ ] `npm run eval:counter-ad`: automatic checks + LLM judge on a set of reference ads.

## Safeguards
- Standard synthetic voices only, never cloning a real person's voice.
- Counter-ads always on behalf of a fictional brand.

## Acceptance criteria
- [ ] A full counter-ad (script + playable spot) in under a minute.
- [ ] The spot matches the requested duration (± 1 s).
- [ ] The rewrite loop stops after at most 3 attempts.
- [ ] "Change angle" produces a different angle.
- [ ] Every decision appears in the audit log.

## Out of scope
Chat, live radio.
