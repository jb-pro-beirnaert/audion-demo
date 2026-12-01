import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { WatchService, type WatchResult } from './watch.service.js';

/** Advertiser's point of view and watch agent (specs/v9). */
@Controller()
export class WatchController {
  constructor(private readonly watch: WatchService) {}

  /** Fictional advertisers the demo can be seen from (with their watchlist), the default first. */
  @Get('personas')
  personas() {
    return this.watch.personas();
  }

  /** Persona and autopilot of a session: { personaBrandId?, autopilot? }. */
  @Patch('sessions/:id/watch')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: { autopilot?: boolean; personaBrandId?: string }) {
    return this.watch.updateSession(id, body ?? {});
  }

  /** "Ripostes" page: watch decisions and counter-ads of a session. */
  @Get('sessions/:id/ripostes')
  ripostes(@Param('id', ParseUUIDPipe) id: string) {
    return this.watch.ripostes(id);
  }

  /** V10: riposte asked from the chat (called by the chat agent's start_riposte tool). */
  @Post('agents/chat/ripostes')
  @HttpCode(200)
  chatRiposte(@Body() body: { sessionId?: string | null; competitor?: string; goal?: string; format?: number }) {
    return this.watch.chatRiposte(body ?? {});
  }

  /** Callback of the Mastra `watch` workflow. */
  @Post('agents/watch/:id')
  @HttpCode(204)
  async result(@Param('id', ParseUUIDPipe) id: string, @Body() body: WatchResult) {
    if (body?.decision && !['riposte', 'skip', 'wait'].includes(body.decision)) throw new BadRequestException('decision must be riposte, skip or wait');
    await this.watch.handleResult(id, body ?? {});
  }
}
