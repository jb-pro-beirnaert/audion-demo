import { Controller, Get, Query } from '@nestjs/common';
import { BehindTheScenesService } from './behind-the-scenes.service.js';

/** GET /behind-the-scenes?sessionId= — evals, costs per audio hour, latency, traces. */
@Controller('behind-the-scenes')
export class BehindTheScenesController {
  constructor(private readonly service: BehindTheScenesService) {}

  @Get()
  get(@Query('sessionId') sessionId?: string) {
    return this.service.get(sessionId?.trim() || undefined);
  }
}
