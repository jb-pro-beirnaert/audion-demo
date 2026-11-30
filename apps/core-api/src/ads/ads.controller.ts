import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { AdsService } from './ads.service.js';

@Controller('ads')
export class AdsController {
  constructor(private readonly ads: AdsService) {}

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.ads.get(id);
  }

  /** Signed URLs of the chunks covering the ad (replay of a single ad). */
  @Get(':id/replay')
  replay(@Param('id', ParseUUIDPipe) id: string) {
    return this.ads.replay(id);
  }

  @Post(':id/analyze')
  @HttpCode(202)
  analyze(@Param('id', ParseUUIDPipe) id: string) {
    return this.ads.reanalyse(id);
  }
}
