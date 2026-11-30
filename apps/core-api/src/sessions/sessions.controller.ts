import { Controller, Get, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import type { Response } from 'express';
import { SessionsService } from './sessions.service.js';

@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get()
  list() {
    return this.sessions.list();
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.get(id);
  }

  @Get(':id/transcript')
  transcript(@Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.transcript(id);
  }

  @Get(':id/ads')
  ads(@Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.ads(id);
  }

  /** Serves the session's audio file, with HTTP range support for seeking. */
  @Get(':id/audio')
  async audio(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    res.sendFile(await this.sessions.audioPath(id), { acceptRanges: true });
  }
}
