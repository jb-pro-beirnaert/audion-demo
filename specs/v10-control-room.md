# V10 — Control room

> See [00-overview.md](00-overview.md) for the general rules, and [v8-riposte-agent.md](v8-riposte-agent.md) for the agent event stream this version displays.

## Goal
See **every agent of the platform working at once**, and understand what each one is, what it may do and why it is built that way.

## Features

### Live agent graph
- A "Salle de contrôle" view: a live graph of the agents (Détecteur → Analyste → Veille → Directeur de création ⇄ Critique → Voix → Humain, plus Chat), driven by `agent.event`.
- The active node lights up, a hand-off animates the edge, each node shows its current label, its runs, tokens and cost.

### Agent cards
- A side column explains each agent: model, tools, guardrails, and why the detector and the analyst are single calls (volume and cost) while the riposte and watch agents loop.

### Riposte from the chat
- The chat can start a riposte ("Prépare une riposte à la dernière pub Carrefour"): a dedicated chat tool calls core-api (not the MCP server, which stays read-only); core-api starts the riposte agent (`trigger = chat`, persona brand by default); the spot waits for human approval like any other. The chat shows a link to the riposte.

### Replay
- A finished session's `agent_events` can be replayed at ×1 / ×5 / ×20.

## Acceptance criteria
- [x] During a session with autopilot on, every agent run appears in the graph within 1 s of its event (events arrive over the session's SSE stream and are applied at once; glows last 1.6 s, hand-offs 1.4 s).
- [x] A finished session can be replayed from its stored events (×1 / ×5 / ×20; tested on a 103-run session).
- [x] The chat starts a riposte on request ("Prépare une riposte à la dernière pub Carrefour" → `start_riposte` → counter-ad `trigger = chat`, waiting for approval; the chat shows "Voir la riposte").

## Open questions
- [x] Chat starting a riposte → **in** (Jean-Bryce): through core-api, never through the read-only MCP server; the spot still waits for human approval.
- [x] Analyst escalation → **out** of V10 (Jean-Bryce).

## Decisions taken during V10
- **Graph**: 8 nodes — Détecteur → Analyste → Veille → Directeur de création → Vous, with Critique (two arcs: hand-off and verdict), Voix and Chat below. HTML cards over an SVG (edges from card border to card border, animated dashes on a hand-off); the graph keeps a minimum width of 760 px and scrolls sideways below. State in `apps/web/src/controlRoom.ts` (pure): a run counts once, a node "works" while one of its runs is between `started` and `finished`, "just acted" for 1.6 s after an event. Voix lights on the riposte agent's `measure_voice` / `submit_spot`; Vous on a finished riposte. A riposte's incoming edge comes from Veille when a watch `riposte` decision happened in the last 90 s, from Chat when the chat acted in the last 60 s.
- **Single calls in the graph**: the detector, analyst and chat runs are recorded by core-api when their result arrives (V8), so live they light as they finish; in the replay their `started` (arrival − latency) makes them "work" for the duration of the call.
- **Activity feed**: the last 8 meaningful events; a detector pass that found nothing is left out (it is most of the traffic).
- **Agent cards**: static bilingual texts (`apps/web/src/agentCards.ts`: role, kind — single call, looping agent, code, human —, tools, guardrails, why) and the model read from Mastra (`GET /agents/catalog`, proxied by core-api).
- **Replay**: `GET /sessions/:id/agent-events` (runs and up to 20,000 events, time order); a virtual clock at ×1 / ×5 / ×20 where a silence longer than 1.5 s (real time) is skipped, so a replay never waits on nothing. "Direct" goes back to the live state.
- **Chat in the session**: the chat sends the session being viewed; its runs are recorded in that session (control room) and a riposte asked from it answers for that session's persona (else the default one), against the competitor's latest analysed airing in the session (else anywhere).
- **Chat action**: `start_riposte` is a chat-agent tool defined in the agents (not on the MCP server, which keeps its 4 read-only tools) and calls core-api `POST /agents/chat/ripostes`; core-api checks the quota, starts the riposte agent and audits it (`actor = chat`). The chat prompt allows it only when the user explicitly asks.
- **Chat eval after the prompt change** (`start_riposte` mentioned): 6/7 then 7/7 on a second run — the miss (Lidl offers, `advertiser_history` expected) is not reproduced; the MCP tools and their eval are unchanged.
- **Demo sources** (Jean-Bryce): the demo plays recording days only (`<YYYY-MM-DD>/` collections) — the test-set `excerpts/` stay in the bucket for the evals but are not offered. No collection menu: the panel shows "Enregistrement du <date>, <first file start> – <last file start>" (Paris time) for the latest day. RMC is removed from the demo (live and recordings): its HLS stream freezes and its recordings are a few seconds.
- **Simpler session view** (Jean-Bryce): the new-advertiser toasts and the watch agent's alerts move from above the tabs to a **Notifications** tab (all of them, with an unseen-count badge). Tab order: Écoute · Tableau de bord · Ripostes · Salle de contrôle · Notifications · Coulisses.
- **Stop vs delete** (Jean-Bryce): the control panel's "Réinitialiser" deleted the running session; it becomes **Supprimer la session** (with a confirmation), and a new **Arrêter** (`POST /demo/stop`) stops Ingest and marks the session done, keeping its data; chunks already queued are still processed.
- **Reset forgets the fingerprints** (Jean-Bryce, demo fix): a reset kept the spot fingerprints but deleted the ads they copy their analysis from, so a replay recognised spots with an empty analysis, skipped their transcription (holes in the detector's transcript) and let the detector resize them. Now deleting a session deletes the fingerprints learnt from its ads, and "Tout réinitialiser" deletes every fingerprint and station jingle (the second-run savings of V7 then need a replay without reset). The worker's fingerprint caches reload as soon as their count changes. Lasting fix to consider later: copy the analysis into the fingerprint and make the detector aware of fingerprint ads.
- **Online deployment** (Jean-Bryce): on his VPS with Dokploy, through `compose.prod.yaml` (production images, no published port, Dokploy domains on `web:8080` and `garage:3900`, `S3_PUBLIC_ENDPOINT` = the Garage domain); Cloud Run (`infra/cloudrun/`) is removed. core-api runs `prisma migrate deploy --config prisma7.config.ts` before starting. Secrets have no default in production (`${VAR:?}`); daily quotas default to 20 / 20 / 100; `SPEECH_PROVIDER=google` (no espeak in the production agents image); access protected by Basic Auth in the front end's nginx (`BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD`, written to an htpasswd file with nginx's `{PLAIN}` scheme by `apps/web/deploy/15-basic-auth.sh` at start; both empty = open) — Dokploy's built-in Basic Auth exists for Applications only, not for Compose apps. Signed Garage URLs stay reachable without it (they expire after 1 h).
