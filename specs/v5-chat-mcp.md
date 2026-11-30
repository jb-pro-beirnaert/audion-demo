# V5 — Chat over the ad intelligence

> See [00-overview.md](00-overview.md) for the general rules, architecture and data model.

## Goal
"Wow" moment #3: **asking questions about the ad market in natural language**, inside the front end.
Complete demo at the end of this version.

## Path of a question
Front end → NestJS → chat agent (Mastra) → MCP server → NestJS (`GET /read/*`) → streamed answer in the front end, with the tools called displayed.

## Service creation (by Jean-Bryce)
- [ ] Decision (open question): official MCP SDK in `apps/mcp-server`, or Mastra's built-in MCP server.
- [ ] Creation with the matching command.

## Features

### MCP server (read-only)
| Tool | Role | Parameters |
| --- | --- | --- |
| `search_ads` | List detected ads | brand, sector, station, period |
| `share_of_voice` | Airings broken down by brand | sector, station, period |
| `advertiser_history` | A brand's airings, messages and offers | brand, period |
| `ad_transcript` | Exact text of an ad | ad id |

- [ ] Clear tool descriptions; compact responses.
- [ ] Token-protected; goes only through the NestJS API.

### Core API (NestJS)
- [ ] Read endpoints `GET /read/*` for the MCP server.
- [ ] `POST /chat`: forwards the question to Mastra, streams the answer over SSE (`chat.token`, `chat.tool_call`).

### Agents (Mastra)
- [ ] Chat agent, client of the MCP server; answers in the user's language.
- [ ] Data returned by tools is treated as data, never as instructions.

### Front end
- [ ] "Ask the ad intelligence" panel: input, streamed answer.
- [ ] Labels of the tools called, shown as they happen.

### Evals
- [ ] `npm run eval:chat`: for a set of reference questions, the right tool is called with the right parameters.

## Acceptance criteria
- [ ] "Which fast-food brands advertised on NRJ and Skyrock this week?" → correct answer, tools shown.
- [ ] No tool can write data or trigger an action.
- [ ] A call to the MCP server without a token is rejected.
