import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Controller()
export class HealthController {
  constructor(private readonly config: ConfigService) {}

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
    };
  }
}
