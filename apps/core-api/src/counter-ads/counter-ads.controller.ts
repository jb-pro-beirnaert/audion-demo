import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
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
    return this.counterAds.create(adId, { brandId: body?.brandId, goal: body?.goal, voice: body?.voice, format: Number(body?.format), trigger: 'user' });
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

  /** V8 export: download the spot (MP3). */
  @Get('counter-ads/:id/spot.mp3')
  async spot(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.counterAds.spotFile(id);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    res.end(f.body);
  }

  /** V8 export: download the brief (Markdown). */
  @Get('counter-ads/:id/brief.md')
  async brief(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.counterAds.brief(id);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    res.end(f.body);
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
