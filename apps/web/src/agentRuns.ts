import type { AgentRunWithEvents } from './api'

// Helpers over agent runs (specs/v8), shared by the components.

/** Latest draft the agent checked (shown on the right while it works). */
export function latestDraft(runs: AgentRunWithEvents[]) {
  const main = runs.find((r) => r.agent === 'riposte' && !r.parentRunId)
  const drafts = (main?.events ?? []).filter((e) => typeof e.data?.draft === 'string')
  const last = drafts.at(-1)
  return last ? { text: String(last.data!.draft), n: drafts.length } : null
}
