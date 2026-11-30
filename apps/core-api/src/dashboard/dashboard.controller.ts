import { Controller, Get, Query } from '@nestjs/common';
import { DashboardService } from './dashboard.service.js';

/** GET /dashboard?sessionId=&station=&sector=&from=&to= — share of voice, timeline, alerts. */
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  get(
    @Query('sessionId') sessionId?: string,
    @Query('station') station?: string,
    @Query('sector') sector?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const clean = (v?: string) => (v && v.trim() ? v.trim() : undefined);
    return this.dashboard.dashboard({
      sessionId: clean(sessionId),
      station: clean(station),
      sector: clean(sector),
      from: clean(from),
      to: clean(to),
    });
  }
}
