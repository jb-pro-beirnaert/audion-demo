import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { DetectionService } from './detection.service.js';
import type { DetectionCallback } from './detection.types.js';

/** Callbacks from the Mastra agents server. */
@Controller('agents')
export class DetectionController {
  constructor(private readonly detection: DetectionService) {}

  @Post('detections')
  @HttpCode(204)
  async detections(@Body() body: DetectionCallback) {
    if (!body?.passId || !body.sessionId || !body.station) {
      throw new BadRequestException('passId, sessionId and station are required');
    }
    await this.detection.handleCallback(body);
  }
}
