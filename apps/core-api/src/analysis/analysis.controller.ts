import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { AnalysisService, type AnalysisCallback } from './analysis.service.js';

/** Callback from the Mastra `ad-analysis` workflow. */
@Controller('agents')
export class AnalysisController {
  constructor(private readonly analysis: AnalysisService) {}

  @Post('analyses')
  @HttpCode(204)
  async analyses(@Body() body: AnalysisCallback) {
    if (!body?.adId) throw new BadRequestException('adId is required');
    await this.analysis.handleCallback(body);
  }
}
