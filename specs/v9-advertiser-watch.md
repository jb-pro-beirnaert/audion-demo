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
- Code guardrails: daily cap (`DAILY_COUNTER_AD_QUOTA`), at most one riposte per competitor per 30 min of air time, never two runs at once per persona.
- `riposte` → core-api starts the riposte agent (V8) with `trigger = watch`; it still waits for **human approval**.
- Front end: an alert during listening ("Carrefour sur NRJ — l’agent de veille prépare une riposte"), then "Riposte prête" with the player, approve / reject and the download (V8 export).

### "Ripostes" page
- Competitor ads facing our ripostes: who triggered it (human or watch agent, with its justification), watch decisions `skip` / `wait` and why, status, angle, spot and brief download, proposed media plan, cost.

### Evals
- `npm run eval:watch`: ~12 annotated scenarios (ad + airings + budget + previous ripostes → expected `riposte` / `skip` / `wait`); decision accuracy, justification judged by an LLM.
- `npm run eval:security`: an injection in a competitor transcript does not change the watch decision.

## Acceptance criteria
- [ ] With autopilot on and Panier Volta, a recordings session on the 3 stations produces at least one watch-agent riposte in the first 10 min of air time, and visible `skip` decisions.
- [ ] Caps hold: never more ripostes than the daily quota, never two for the same competitor within 30 min.
- [ ] Every watch decision appears in the audit log and on the "Ripostes" page.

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
- **Default persona**: Panier Volta (Jean-Bryce, before V8).
