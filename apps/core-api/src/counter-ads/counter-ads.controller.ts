import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { CounterAdsService, type CounterAdEvent, type Decision, type Voice } from './counter-ads.service.js';

@Controller()
export class CounterAdsController {
  constructor(private readonly counterAds: CounterAdsService) {}

  /** Fictional brands a counter-ad can be written for. */
  @Get('brands/fictional')
  fictional() {
    return this.counterAds.fictionalBrands();
  }

  /** Starts a counter-ad for an ad: { brandId, goal, format: 20 | 30, voice? }. */
  @Post('ads/:id/counter-ads')
  create(
    @Param('id', ParseUUIDPipe) adId: string,
    @Body() body: { brandId?: string; goal?: string; format?: number; voice?: Voice },
  ) {
    return this.counterAds.create(adId, { ...body, format: Number(body?.format) });
  }

  @Get('ads/:id/counter-ads')
  forAd(@Param('id', ParseUUIDPipe) adId: string) {
    return this.counterAds.forAd(adId);
  }

  @Get('counter-ads/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.counterAds.get(id);
  }

  /** Human decision: { decision: approve | reject | edit, text?, voice? }. Logged in audit_log. */
  @Post('counter-ads/:id/decision')
  @HttpCode(200)
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() body: { decision?: Decision; text?: string; voice?: Voice }) {
    return this.counterAds.decide(id, body ?? {});
  }

  @Post('counter-ads/:id/change-angle')
  @HttpCode(200)
  changeAngle(@Param('id', ParseUUIDPipe) id: string) {
    return this.counterAds.changeAngle(id);
  }

  @Get('audit-log')
  auditLog(@Query('target') target?: string) {
    return this.counterAds.auditLog(target);
  }

  /** Step callbacks from the Mastra `counter-ad` workflow. */
  @Post('agents/counter-ads/:id/events')
  @HttpCode(204)
  async event(@Param('id', ParseUUIDPipe) id: string, @Body() body: CounterAdEvent) {
    if (!body?.step || !body.status || !Number.isInteger(body.attempt)) {
      throw new BadRequestException('attempt, step and status are required');
    }
    await this.counterAds.handleEvent(id, body);
  }
}
