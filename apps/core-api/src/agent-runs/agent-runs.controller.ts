import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AGENT_EVENT_KINDS, AgentRunsService, type AgentEventInput } from './agent-runs.service.js';

@Controller()
export class AgentRunsController {
  constructor(private readonly runs: AgentRunsService) {}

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
