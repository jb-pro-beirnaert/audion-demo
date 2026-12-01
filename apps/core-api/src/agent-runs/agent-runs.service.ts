import { randomUUID } from 'node:crypto';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CostsService } from '../costs/costs.service.js';
import { EventsService } from '../events/events.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const AGENT_EVENT_KINDS = ['started', 'note', 'tool_call', 'tool_result', 'decision', 'handoff', 'finished', 'failed'] as const;
export type AgentEventKind = (typeof AGENT_EVENT_KINDS)[number];

export type AgentUsage = {
  service: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  characters?: number;
  latencyMs?: number;
};

/** One event posted by an agent (POST /agents/runs/:runId/events), or recorded by core-api itself. */
export type AgentEventInput = {
  kind: AgentEventKind;
  label: string;
  data?: Record<string, unknown>;
  usage?: AgentUsage[];
  /** Run description, read on `started` only. */
  agent?: string;
  sessionId?: string | null;
  parentRunId?: string | null;
  subject?: { type: string; id: string; attempt?: number };
  traceId?: string;
};

/** Cost service name of an agent (cost_events.service). */
const COST_SERVICE: Record<string, string> = {
  riposte: 'counter_ad',
  critic: 'counter_ad',
  watch: 'counter_ad',
  detector: 'detection',
  analyst: 'analysis',
  chat: 'chat',
};

/**
 * Agent runs and their events (specs/v8): stored, costed, relayed over SSE as `agent.event`.
 * Agents post their events in order (one run at a time per poster), so `seq` is the count so far.
 */
@Injectable()
export class AgentRunsService {
  private readonly logger = new Logger(AgentRunsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly costs: CostsService,
    private readonly events: EventsService,
  ) {}

  async ingest(runId: string, e: AgentEventInput) {
    let run = await this.prisma.agentRun.findUnique({ where: { id: runId } });
    if (!run) {
      if (e.kind !== 'started' || !e.agent) {
        this.logger.warn(`Event ${e.kind} for unknown run ${runId}: ignored`);
        return;
      }
      // A session deleted meanwhile (reset): the run is not attached to it.
      const sessionId = e.sessionId && (await this.prisma.demoSession.findUnique({ where: { id: e.sessionId }, select: { id: true } })) ? e.sessionId : null;
      run = await this.prisma.agentRun.create({
        data: {
          id: runId,
          agent: e.agent,
          sessionId,
          parentRunId: e.parentRunId ?? null,
          subjectType: e.subject?.type ?? null,
          subjectId: e.subject?.id ?? null,
          attempt: e.subject?.attempt ?? null,
          label: e.label,
        },
      });
    }

    let costUsd = 0;
    let llmSteps = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    for (const u of e.usage ?? []) {
      if (u.service === 'tts') {
        costUsd += await this.costs.recordTts(run.sessionId, u.model, u.characters ?? 0);
      } else {
        llmSteps++;
        inputTokens += u.inputTokens;
        outputTokens += u.outputTokens;
        costUsd += await this.costs.recordTokens(COST_SERVICE[run.agent] ?? run.agent, run.sessionId, u.model, u.inputTokens, u.outputTokens, u.latencyMs);
      }
    }

    const seq = await this.prisma.agentEvent.count({ where: { runId } });
    const ended = e.kind === 'finished' || e.kind === 'failed';
    const [event, updated] = await this.prisma.$transaction([
      this.prisma.agentEvent.create({
        data: { runId, seq, kind: e.kind, label: e.label.slice(0, 300), data: (e.data ?? undefined) as Prisma.InputJsonValue | undefined },
      }),
      this.prisma.agentRun.update({
        where: { id: runId },
        data: {
          label: e.label.slice(0, 300),
          steps: { increment: llmSteps },
          toolCalls: { increment: e.kind === 'tool_call' || e.kind === 'handoff' ? 1 : 0 },
          inputTokens: { increment: inputTokens },
          outputTokens: { increment: outputTokens },
          costUsd: { increment: costUsd },
          ...(e.traceId ? { langfuseTraceId: e.traceId } : {}),
          ...(ended ? { status: e.kind === 'finished' ? 'done' : 'failed', endedAt: new Date() } : {}),
        },
      }),
    ]);
    this.events.emit('agent.event', updated.sessionId ?? '', { ...this.eventView(event), run: this.runView(updated) });
    return updated;
  }

  /**
   * A run core-api already knows the result of (detector, analyst, chat: single calls started by
   * core-api): recorded at once as `started` + `finished`, with its usage. Costs are recorded by
   * the caller as before, so this one records none.
   */
  async recordCompleted(r: {
    agent: string;
    sessionId: string | null;
    subject?: { type: string; id: string };
    label: string;
    data?: Record<string, unknown>;
    usage?: { inputTokens: number; outputTokens: number; latencyMs?: number };
    traceId?: string | null;
    failed?: boolean;
  }) {
    try {
      const ended = new Date();
      const started = new Date(ended.getTime() - (r.usage?.latencyMs ?? 0));
      const run = await this.prisma.agentRun.create({
        data: {
          id: randomUUID(),
          agent: r.agent,
          sessionId: r.sessionId,
          subjectType: r.subject?.type ?? null,
          subjectId: r.subject?.id ?? null,
          status: r.failed ? 'failed' : 'done',
          label: r.label,
          steps: r.usage ? 1 : 0,
          inputTokens: r.usage?.inputTokens ?? 0,
          outputTokens: r.usage?.outputTokens ?? 0,
          langfuseTraceId: r.traceId ?? null,
          startedAt: started,
          endedAt: ended,
          events: {
            create: [
              { seq: 0, kind: 'started', label: r.label, at: started },
              { seq: 1, kind: r.failed ? 'failed' : 'finished', label: r.label, data: (r.data ?? undefined) as Prisma.InputJsonValue | undefined, at: ended },
            ],
          },
        },
        include: { events: { orderBy: { seq: 'asc' } } },
      });
      const last = run.events.at(-1)!;
      this.events.emit('agent.event', run.sessionId ?? '', { ...this.eventView(last), run: this.runView(run) });
    } catch (err) {
      // The live view is a bonus: never fail the caller for it.
      this.logger.warn(`Agent run of ${r.agent} not recorded: ${(err as Error).message}`);
    }
  }

  private eventView(e: { id: bigint; runId: string; seq: number; kind: string; label: string; data: unknown; at: Date }) {
    return { id: Number(e.id), runId: e.runId, seq: e.seq, kind: e.kind, label: e.label, data: e.data, at: e.at };
  }

  private runView(r: {
    id: string;
    agent: string;
    sessionId: string | null;
    parentRunId: string | null;
    subjectType: string | null;
    subjectId: string | null;
    attempt: number | null;
    status: string;
    label: string | null;
    steps: number;
    toolCalls: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    langfuseTraceId: string | null;
    startedAt: Date;
    endedAt: Date | null;
  }) {
    return r;
  }

  /** Runs of a subject (e.g. a counter-ad attempt), parents and sub-runs, with their events in order. */
  async forSubject(type: string, id: string, attempt?: number) {
    const runs = await this.prisma.agentRun.findMany({
      where: { subjectType: type, subjectId: id, ...(attempt !== undefined ? { attempt } : {}) },
      orderBy: { startedAt: 'asc' },
      include: { events: { orderBy: { seq: 'asc' } } },
    });
    return runs.map(({ events, ...run }) => ({ ...this.runView(run), events: events.map((e) => this.eventView(e)) }));
  }

  /** Runs of a session (or the most recent ones), newest first, without events. */
  async list(sessionId?: string, limit = 200) {
    return this.prisma.agentRun.findMany({
      where: sessionId ? { sessionId } : {},
      orderBy: { startedAt: 'desc' },
      take: Math.min(1000, limit),
    });
  }

  /**
   * V10: every run of a session and all their events in time order (control room: initial
   * state and replay). Each event carries its run's agent, parent and subject.
   */
  async sessionTimeline(sessionId: string) {
    const runs = await this.prisma.agentRun.findMany({ where: { sessionId }, orderBy: { startedAt: 'asc' } });
    const events = await this.prisma.agentEvent.findMany({
      where: { run: { sessionId } },
      orderBy: [{ at: 'asc' }, { seq: 'asc' }],
      take: 20_000,
    });
    const byId = new Map(runs.map((r) => [r.id, r]));
    return {
      runs,
      events: events.map((e) => {
        const r = byId.get(e.runId)!;
        return { ...this.eventView(e), agent: r.agent, parentRunId: r.parentRunId, subjectType: r.subjectType, subjectId: r.subjectId };
      }),
    };
  }

  async get(id: string) {
    const run = await this.prisma.agentRun.findUnique({ where: { id }, include: { events: { orderBy: { seq: 'asc' } } } });
    if (!run) throw new NotFoundException('Unknown agent run');
    const { events, ...rest } = run;
    return { ...this.runView(rest), events: events.map((e) => this.eventView(e)) };
  }
}
