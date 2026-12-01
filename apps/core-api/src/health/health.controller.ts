import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { QuotaService } from '../quota/quota.service.js';

@Controller()
export class HealthController {
  constructor(
    private readonly config: ConfigService,
    private readonly quota: QuotaService,
  ) {}

  /** Liveness probe (Compose healthcheck; the worker waits for it). */
  @Get('health')
  health() {
    return { ok: true };
  }

  /** Public settings for the front end (links to Langfuse traces). */
  @Get('config')
  publicConfig() {
    return {
      langfuseBaseUrl: this.config.get<string>('LANGFUSE_BASE_URL') ?? 'https://cloud.langfuse.com',
      langfuseProjectId: this.config.get<string>('LANGFUSE_PROJECT_ID') ?? null,
      liveEnabled: this.config.get<string>('DISABLE_LIVE') !== 'true',
    };
  }

  /** Today's usage against the daily quota (online deployment). */
  @Get('quota')
  quotaStatus() {
    return this.quota.status();
  }
}
