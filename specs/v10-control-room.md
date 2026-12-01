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
- [ ] During a session with autopilot on, every agent run appears in the graph within 1 s of its event.
- [ ] A finished session can be replayed from its stored events.

## Open questions
- [x] Chat starting a riposte → **in** (Jean-Bryce): through core-api, never through the read-only MCP server; the spot still waits for human approval.
- [x] Analyst escalation → **out** of V10 (Jean-Bryce).

## Decisions taken during V10
