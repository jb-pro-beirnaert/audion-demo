import { Controller, Get } from '@nestjs/common';

/** Liveness probe (Compose healthcheck; the worker waits for it). */
@Controller('health')
export class HealthController {
  @Get()
  health() {
    return { ok: true };
  }
}
