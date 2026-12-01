import { randomUUID } from 'node:crypto';
import { postToCore } from './env';

// Agent event stream (specs/v8): every run of a looping agent reports what it does, in order,
// to core-api (POST /agents/runs/:runId/events), which stores it and relays it over SSE.

export type AgentEventKind = 'started' | 'note' | 'tool_call' | 'tool_result' | 'decision' | 'handoff' | 'finished' | 'failed';

export type RunUsage = {
  service: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  characters?: number;
  latencyMs?: number;
};

export type RunDescription = {
  agent: string;
  sessionId?: string | null;
  parentRunId?: string | null;
  subject?: { type: string; id: string; attempt?: number };
};

/**
 * One agent run. Events are posted one after the other (a promise chain keeps their order);
 * a failed post is logged and never breaks the agent. `post` can be replaced (evals: no core-api).
 */
export class AgentRun {
  readonly id = randomUUID();
  private chain: Promise<void> = Promise.resolve();
  private started = false;

  constructor(
    private readonly run: RunDescription,
    private readonly post: (path: string, body: unknown) => Promise<void> = postToCore,
  ) {}

  emit(kind: AgentEventKind, label: string, data?: Record<string, unknown>, usage?: RunUsage[], traceId?: string) {
    const body = {
      kind,
      label,
      data,
      usage: usage?.length ? usage : undefined,
      traceId,
      ...(!this.started ? { agent: this.run.agent, sessionId: this.run.sessionId ?? null, parentRunId: this.run.parentRunId ?? null, subject: this.run.subject } : {}),
    };
    this.started = true;
    this.chain = this.chain
      .then(() => this.post(`/agents/runs/${this.id}/events`, body))
      .catch((err: Error) => console.warn(`agent event ${kind} of ${this.run.agent} not sent: ${err.message}`));
    return this.chain;
  }

  /** Waits for every event posted so far. */
  flush() {
    return this.chain;
  }
}

/** For evals: an agent run that posts nowhere. */
export const silentPost = async () => undefined;
