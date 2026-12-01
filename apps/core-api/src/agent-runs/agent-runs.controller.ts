import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AGENT_EVENT_KINDS, AgentRunsService, type AgentEventInput } from './agent-runs.service.js';

@Controller()
export class AgentRunsController {
  constructor(
    private readonly runs: AgentRunsService,
    private readonly config: ConfigService,
  ) {}

  /** V10: the agents registered in Mastra with their model (control room cards). */
  @Get('agents/catalog')
  async catalog() {
    const res = await fetch(`${this.config.getOrThrow<string>('AGENTS_URL')}/api/agents`);
    if (!res.ok) return [];
    const agents = (await res.json()) as Record<string, { id: string; name: string; provider?: string; modelId?: string; description?: string }>;
    return Object.values(agents).map((a) => ({ id: a.id, name: a.name, model: a.modelId ? `${a.provider ?? ''}/${a.modelId}` : null, description: a.description ?? null }));
  }

  /** V10: every agent run and event of a session, in time order (control room and replay). */
  @Get('sessions/:id/agent-events')
  timeline(@Param('id', ParseUUIDPipe) id: string) {
    return this.runs.sessionTimeline(id);
  }

  /** Events posted by the agents (Mastra), in order, per run. */
  @Post('agents/runs/:runId/events')
  @HttpCode(204)
  async event(@Param('runId', ParseUUIDPipe) runId: string, @Body() body: AgentEventInput) {
    if (!AGENT_EVENT_KINDS.includes(body?.kind) || typeof body.label !== 'string') {
      throw new BadRequestException(`kind (${AGENT_EVENT_KINDS.join(', ')}) and label are required`);
    }
    await this.runs.ingest(runId, body);
  }

  /** Runs of a session (newest first), or of a subject with their events: ?subjectType=counter_ad&subjectId=…&attempt=… */
  @Get('agent-runs')
  list(
    @Query('sessionId') sessionId?: string,
    @Query('subjectType') subjectType?: string,
    @Query('subjectId') subjectId?: string,
    @Query('attempt') attempt?: string,
  ) {
    if (subjectType && subjectId) return this.runs.forSubject(subjectType, subjectId, attempt ? Number(attempt) : undefined);
    return this.runs.list(sessionId);
  }

  @Get('agent-runs/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.runs.get(id);
  }
}
