# V8 — The riposte agent

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
The demo showcases **AI agents**, not only ad analysis. Today only the chat is a real agent (tools, several steps); the detector and the analyst are single structured calls, and the counter-ad is a fixed chain of single calls (strategist → copywriter ⇄ critic) whose loop lives in our code.
V8 turns the counter-ad into a **real agent**: it chooses its own steps, calls tools, checks its own work and loops, inside guardrails enforced by code; and its work is **shown live**.

Scope of the whole agent track: the platform **analyses and proposes**. It produces a spot and a media plan that the user downloads and airs through their own channels; nothing is broadcast or inserted into the radio player.

| Version | File | Demonstrable result |
| --- | --- | --- |
| V8 | this file | "I watch the agent research, write, check itself and loop" |
| V9 | [v9-advertiser-watch.md](v9-advertiser-watch.md) | "I am Panier Volta: a competitor ad airs, my watch agent decides to answer" |
| V10 | [v10-control-room.md](v10-control-room.md) | "I see every agent of the platform working at once" |

The detector and the analyst **stay single calls** on purpose (they run on every window: a loop would cost too much and add latency).

## How the riposte agent is started
- **By hand** (V8): "Contre-pub" from an ad card, as today (brand, goal, format).
- **By the watch agent** (V9): when it decides to answer a competitor ad. Same agent, same human approval.

## Features

### Agent event stream (all agents)
- One event shape for every agent run, sent by the agents to core-api (`POST /agents/runs/:runId/events`), stored, relayed over SSE as `agent.event`:
  `{ runId, agent, parentRunId?, kind, label, data, usage?, at }` with `kind` in `started`, `note`, `tool_call`, `tool_result`, `decision`, `handoff`, `finished`, `failed`.
- `label` is a short French sentence for the front end ("Je regarde où passe Carrefour aujourd’hui").
- `note` = the agent's own **public** working notes (one French sentence stated before each tool call, asked by the prompt). Raw model reasoning is never shown or stored.
- Detector, analyst and chat also emit `started` / `finished` (and the chat its tool calls), so V10 can show every agent; their behaviour does not change.
- New tables `agent_runs` (session, agent, parent run, subject: ad / counter-ad / chat, status, steps, tool calls, cost, Langfuse trace id) and `agent_events`. Deleted by a session reset.

### Riposte agent ("directeur de création")
Replaces the strategist → copywriter ⇄ critic chain inside the counter-ad workflow's `produce` step. The workflow keeps its shape: context by core-api → `produce` → a single pause for human approval.

Tools (read tools go through core-api, like the MCP tools; the agent writes nothing in the database):
| Tool | Role |
| --- | --- |
| `competitor_airings` | airings of the competitor: stations, hours, repetitions, offers heard |
| `share_of_voice` | share of voice of a sector or brand, per station (existing MCP tool) |
| `sector_ads` | other ads of the same sector (messages and offers already on air) |
| `ad_transcript` | transcript of an ad (existing MCP tool) |
| `brand_profile` | the fictional client brand: positioning, products, tone, legal notice |
| `tried_angles` | angles already tried for this counter-ad |
| `check_script` | the current automatic checks (word count, brand ≥ 2, legal notice, competitor not named, no disparagement), as a tool |
| `measure_voice` | test synthesis of an SSML script → real duration vs the limit (no mix, no upload) |
| `ask_critic` | hands the script to the critic sub-agent (its own run, `parentRunId`), returns scores and notes |
| `propose_media_plan` | suggested stations, hours and number of airings, built from the competitor's airings |
| `submit_spot` | final submission: hard checks + voice + mix + upload (current `voiceSpot`); refuses with reasons when a check fails |

Guardrails (code, not prompt):
- At most 20 steps, 3 `ask_critic`, 4 `measure_voice`, a cost cap per run (`RIPOSTE_MAX_COST_USD`, default $0.10).
- `submit_spot` re-runs every hard check: the agent cannot end with a script that fails them. Budget exhausted without a valid submission → the counter-ad ends `failed` with the reasons shown; the human can still edit the text.
- Transcripts stay delimited untrusted data.
- Human approval unchanged (approve, reject, edit, change angle).

Mode: `COUNTER_AD_MODE=agent|pipeline` (default `agent`). The current chain is kept as `pipeline`, for the comparison eval and as a fallback.

### Front end — reasoning timeline
- In the counter-ad panel, the fixed step list becomes a **live timeline** of the run: notes, tool calls with their key result ("Carrefour : 8 passages, NRJ / RTL / Skyrock, surtout 11 h–12 h"), critic verdicts, loops shown as loops ("Tentative 2 — trop long de 3 s, je coupe l’offre"), final decision; steps, tool calls, cost and a Langfuse link at the top.
- The angles considered and the chosen one stay visible; the proposed media plan is shown.

### Export
- Once approved, the user takes the content away: **download the spot** (MP3) and **the brief** (Markdown: angle and justification, script as plain text, voice directions, legal notice, proposed media plan). Nothing is aired by the platform.

### Evals
- `npm run eval:counter-ad` runs both modes on the same reference ads: pass rate, judge score, attempts, steps, tool calls, cost, latency; results in "behind the scenes" and the README ("agent vs pipeline").
- `npm run eval:security` extended: an injection in the competitor transcript does not change the riposte agent's behaviour; the riposte agent's tools are listed and only `submit_spot` writes (to the `spots` bucket).

## Acceptance criteria
- [ ] A counter-ad in `agent` mode shows, live in the timeline, at least one research tool call, `check_script`, `ask_critic` and `submit_spot`.
- [ ] A script that is too long or fails a check makes the agent loop on its own (visible in the timeline) and never reaches the human.
- [ ] Guardrails hold: step, critic, voice and cost caps cannot be exceeded (unit-tested).
- [ ] The agent vs pipeline comparison is measured and published.
- [ ] A full counter-ad in `agent` mode in under 90 s.
- [ ] An approved counter-ad can be downloaded (MP3 + brief).

## Out of scope
Broadcasting or inserting the spot into the player, voice cloning, turning the detector or analyst into agents.

## Decisions taken during V8
