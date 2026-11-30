import { BadRequestException, Body, Controller, Post } from '@nestjs/common';
import { ChunksService, type ChunkPing } from './chunks.service.js';

/** Called by Ingest for every chunk (Docker network only). */
@Controller('chunks')
export class ChunksController {
  constructor(private readonly chunks: ChunksService) {}

  @Post()
  receive(@Body() body: ChunkPing) {
    const ok =
      body &&
      typeof body.sessionId === 'string' &&
      typeof body.station === 'string' &&
      Number.isInteger(body.index) &&
      Number.isInteger(body.startMs) &&
      Number.isInteger(body.endMs) &&
      ['speech', 'music', 'failed'].includes(body.type);
    if (!ok) throw new BadRequestException('sessionId, station, index, startMs, endMs and type are required');
    return this.chunks.receive(body);
  }
}
