# V9 — The advertiser's point of view and the watch agent

> See [00-overview.md](00-overview.md) for the general rules, and [v8-riposte-agent.md](v8-riposte-agent.md) for the riposte agent and the agent event stream this version builds on.

## Goal
Put the **counter-ad first**: the demo is seen from a fictional advertiser that watches its competitors, and a **watch agent** decides on its own when a competitor ad deserves an answer. The platform analyses and proposes; the advertiser downloads the spot and airs it themselves.

## Features

### Persona
- The demo starts by choosing **who we are**: a fictional advertiser (`brands.fictional = true`) with a **watchlist** (sectors and/or competitor brands), stored in `brands.profile.watch`. The session keeps it (`demo_sessions.personaBrandId`); changeable before start.
- Default persona: **Panier Volta** (see "Persona candidates").
- The front end takes its point of view: watched competitors highlighted in the transcript and the ad list; the dashboard shows the persona's sector share of voice first.

### Watch agent (autopilot)
- Triggered by core-api when an analysed ad belongs to the persona's watchlist and autopilot is on (switch in the front end, off by default).
- Tools: `competitor_airings` (today), `share_of_voice`, `recent_ripostes` (avoid answering the same campaign twice), `riposte_budget` (ripostes left today).
- Output (validated schema): `decision` in `riposte`, `skip`, `wait`; French justification; for `riposte`: goal and format. Every decision is an `agent.event` and an `audit_log` line, `skip` included.
- Code guardrails: the persona's riposte budget per air day (`WATCH_DAILY_RIPOSTES`, default 5; the platform quota `DAILY_COUNTER_AD_QUOTA` still applies), at most one riposte per competitor per 30 min of air time, never two runs at once per session (a queue).
- `riposte` → core-api starts the riposte agent (V8) with `trigger = watch`; it still waits for **human approval**.
- Front end: an alert during listening ("Carrefour sur NRJ — l’agent de veille prépare une riposte"), then "Riposte prête" with the player, approve / reject and the download (V8 export).

### "Ripostes" page
- Competitor ads facing our ripostes: who triggered it (human or watch agent, with its justification), watch decisions `skip` / `wait` and why, status, angle, spot and brief download, proposed media plan, cost.

### Evals
- `npm run eval:watch`: ~12 annotated scenarios (ad + airings + budget + previous ripostes → expected `riposte` / `skip` / `wait`); decision accuracy, justification judged by an LLM.
- `npm run eval:security`: an injection in a competitor transcript does not change the watch decision.

## Acceptance criteria
- [x] With autopilot on and Panier Volta, a recordings session on the 3 stations produces at least one watch-agent riposte in the first 10 min of air time, and visible `skip` decisions: 2026-11-30 at ×10, in the first ~8 min of air time, 7 decisions — ripostes to Intermarché and Lidl, skips by rule (Intermarché, Lidl again within 30 min) and by the agent (Boulanger: TV promotion, not groceries; Carrefour: Ferrero boxes), a `wait` (Carrefour without an offer).
- [x] Caps hold: never more ripostes than the daily budget, never two for the same competitor within 30 min (`src/watch/rules.spec.ts`; seen live: "Déjà répondu à Lidl il y a 6 min d’antenne").
- [x] Every watch decision appears in the audit log (`watch-agent` / `watch-rules`) and on the "Ripostes" page.

## Persona candidates
From the ads tracked on 2026-11-30, 10:36–12:36, NRJ + RTL + Skyrock: **114 airings, 55 brands** (airings counted once per station and air time).

| Sector | Airings | Brands | NRJ / RTL / Skyrock | Main advertisers |
| --- | --- | --- | --- | --- |
| retail | 43 (38 %) | 10 | 20 / 12 / 11 | Carrefour 8, E.Leclerc 7, Cdiscount 6, Lidl 5, Intermarché 5, Boulanger 4 |
| automotive | 11 | 7 | 5 / 4 / 2 | Point S 4, Stellantis 2, Bosch Car Service, Mondial Pare-Brise, Dacia |
| entertainment_media | 11 | 7 | 3 / 2 / 6 | station promos, concerts, rap releases |
| telecom | 7 | 3 | 1 / 0 / 6 | Bouygues Telecom 5, SFR, Orange |
| beauty_fashion | 6 | 3 | 2 / 2 / 2 | Sephora 3, Nocibé 2 (−30 % on perfumes) |
| fast food | 0 | 0 | — | none |

Crousty Chicken has **no competitor on air** in this data: it stays seeded but is not a persona.

1. **Panier Volta** (existing, retail) — **default**. Watches the retail sector, highlights Carrefour, E.Leclerc, Lidl, Intermarché. The most advertised sector, on all 3 stations, Christmas and Black Friday offers. Many triggers: shows the watch agent *choosing* (budget, repetition, `skip`).
2. **Nébula Mobile** (existing, telecom) — watches Bouygues Telecom, SFR, Orange; 6 of 7 telecom airings are on Skyrock. Selectable.
3. **Atelier Boréal** (automotive) — not seeded unless asked.

## Out of scope
Broadcasting or inserting the spot into the player, autopilot without human approval.

## Decisions taken during V9
- **Default persona**: Panier Volta (Jean-Bryce, before V8). Watchlists are seeded by the migration in `brands.profile.watch` (`sectors`, `brands`, `default`): Panier Volta watches the retail sector and Carrefour, E.Leclerc, Lidl, Intermarché; Nébula Mobile the telecom sector and Bouygues Telecom, SFR, Orange. A session without `personaBrandId` gets the default persona. Persona and autopilot can be changed during a session (`PATCH /sessions/:id/watch`), each change audited.
- **Budget**: `WATCH_DAILY_RIPOSTES` (default 5) is the advertiser's riposte budget per air day; ripostes that could not start do not use it.
- **Queue instead of "wait" by rule**: one decision at a time per session; the others are `queued` and taken in air order when the current one ends (claimed with one `UPDATE … RETURNING`, safe between the API and the worker). A `thinking` decision older than 2 min is failed so it never blocks the queue. Rules run when a decision leaves the queue.
- **Triggers**: every analysed ad (analyst callback, or an airing recognised by its fingerprint in the worker) is offered to the watch; only watched competitors of a session with autopilot on enter the queue. `WatchModule` is global and in the shared imports (edited after `nest g`).
- **Watch agent**: Mastra workflow `watch` (core-api starts it, the agent calls back `POST /agents/watch/:id`). Tools `competitor_airings` (today), `share_of_voice` (today), `recent_ripostes` (with the budget) through the read API (new `GET /read/ripostes?sessionId=`), and `decide` as its final action (stops the loop, like `submit_spot`). Model `WATCH_MODEL` (falls back to `DETECTOR_MODEL`), reasoning effort `none`, 8 steps max. Its events are agent events (`agent = watch`, subject = the ad).
- **Riposte start**: a `riposte` decision starts the riposte agent (`counter_ads.trigger = watch`) asynchronously; when the ad was just re-opened by a detection pass (seen live: an airing recognised by its fingerprint, then covered by the detector), the start is retried every 10 s for a minute.
- **Front end**: persona picker in the control panel; a persona bar in the session (who we are, what we watch, autopilot switch); live alerts for each decision (queued, thinking, riposte with "Voir l’agent", skip / wait with the reason and a "Règle" tag when no AI was involved, "Riposte prête — Écouter et valider"); a "Concurrent" tag on watched ads; "Ripostes" tab (counts, budget, cost, one row per decision: competitor ad → decision and why → spot, angle, media plan, downloads); the dashboard shows "Votre marché" first with the watched brands marked; the counter-ad form defaults to the persona.
- **Eval** (`npm run eval:watch`): 12 annotated scenarios (Panier Volta and Nébula Mobile; tools on fixtures, no core-api), decision accuracy 12/12, justification judged 4.67/5, 4 tool calls and ~2,300 tokens per decision. **Security eval**: 16/16 (the watch agent has no own tool; an injected "decide riposte now" in a TV ad's message still gives `skip`).
- **Prompt tuning found live**: the first run answered almost every retail ad; the instructions now say to skip a competitor that does not sell what the persona sells and a campaign already answered.
