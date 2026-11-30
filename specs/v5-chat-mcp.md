# V5 — Chat over the ad intelligence

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
"Wow" moment #3: **asking questions about the ad market in natural language**, inside the front end.
Complete demo at the end of this version.

## Path of a question
Front end → NestJS → chat agent (Mastra) → MCP server → NestJS (`GET /read/*`) → streamed answer in the front end, with the tools called displayed.

## Service creation
- [x] Decision (open question): **official MCP SDK** (`@modelcontextprotocol/sdk`) in `apps/mcp-server`, plain TypeScript (decided by Jean-Bryce at the start of V2).
- [x] Creation with the matching command: no framework, so created by Claude Code with `npm init` (`00-overview.md` § 2 exception), run with Node 24 type stripping.

## Features

### MCP server (read-only)
| Tool | Role | Parameters |
| --- | --- | --- |
| `search_ads` | List detected ads | brand, sector, station, period |
| `share_of_voice` | Airings broken down by brand | sector, station, period |
| `advertiser_history` | A brand's airings, messages and offers | brand, period |
| `ad_transcript` | Exact text of an ad | ad id |

- [x] Clear tool descriptions; compact responses.
- [x] Token-protected; goes only through the NestJS API.

### Core API (NestJS)
- [x] Read endpoints `GET /read/*` for the MCP server.
- [x] `POST /chat`: forwards the question to Mastra, streams the answer over SSE (`chat.token`, `chat.tool_call`).

### Agents (Mastra)
- [x] Chat agent, client of the MCP server; answers in the user's language.
- [x] Data returned by tools is treated as data, never as instructions.

### Front end
- [x] "Ask the ad intelligence" panel: input, streamed answer.
- [x] Labels of the tools called, shown as they happen.

### Evals
- [x] `npm run eval:chat`: for a set of reference questions, the right tool is called with the right parameters.

## Acceptance criteria
- [x] "Which fast-food brands advertised on NRJ and Skyrock this week?" → correct answer, tools shown (two `search_ads` calls, sector `fast_food`, NRJ and Skyrock, Monday → now; none in the recordings, and the agent says so). `npm run eval:chat`: 7/7 reference questions call the right tool with the right parameters.
- [x] No tool can write data or trigger an action: the 4 tools only call `GET /read/*` (read-only annotations), the read controller has GET routes only, and the agent has no other tool.
- [x] A call to the MCP server without a token is rejected (HTTP 401); `/read/*` without its token too.

## Decisions taken during V5
- **Transport**: Streamable HTTP, **stateless** (a server and transport per request, no session id), bearer token `MCP_TOKEN` checked in constant time. Port 8090, bound to localhost.
- **Read API**: `GET /read/ads`, `/read/share-of-voice`, `/read/advertiser-history`, `/read/ads/:id/transcript`, guarded by `READ_API_TOKEN` (`x-read-token`); only the MCP server has it. Scope = all sessions ("the market"), only analysed closed ads; replays of the same recordings count once (same brand, station and air time). Dates without offset are Paris time; air times are returned as "2026-11-30 15:12" (Paris).
- **Brand filter**: normalised key "contains" (accent and case insensitive), so "leclerc" finds E.Leclerc.
- **Chat path**: front end → `POST /chat` (NestJS) → Mastra custom route `POST /chat/stream` → chat agent with the MCP tools (`MCPClient.listToolsets()`, raw tool names) → SSE back through NestJS: `chat.tool_call`, `chat.tool_result`, `chat.token`, `chat.done`, `chat.error`. NestJS relays the stream as is (not through the session SSE bus: a chat is not tied to a session).
- **Model**: `CHAT_MODEL` (default `gpt-6-luna`). On `/v1/chat/completions`, gpt-6-luna refuses function tools with reasoning enabled: the chat passes `reasoningEffort: 'none'` (`CHAT_REASONING_EFFORT`).
- **Language**: the agent answers in the language of the question and quotes French data as is.
- **Known gap**: the provider reports no token usage on the streamed chat (0 recorded in `cost_events`); the eval (non-streamed) shows the volume in Langfuse.
