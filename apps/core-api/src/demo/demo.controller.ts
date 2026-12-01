import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { DemoService, type StartRecordings } from './demo.service.js';

/** Demo control panel (specs/v2): start, pause, resume, speed, stop, reset. */
@Controller('demo')
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  @Get('state')
  state() {
    return this.demo.state();
  }

  /**
   * Recordings mode: { collection, stations: [1 to 4], speed }; live mode: { mode: "live",
   * stations: [1 to 4] }. Upload mode goes through POST /uploads.
   */
  @Post('start')
  @HttpCode(200)
  start(@Body() body: StartRecordings & { mode?: 'recordings' | 'live'; maxMinutes?: number }) {
    return body?.mode === 'live'
      ? this.demo.startLive(body.stations, Number(body.maxMinutes) || undefined, body.personaBrandId)
      : this.demo.startRecordings(body);
  }

  /** Known stations and their stream URL (live mode). */
  @Get('stations')
  stations() {
    return this.demo.stations();
  }

  @Post('pause')
  @HttpCode(200)
  pause() {
    return this.demo.pause();
  }

  @Post('resume')
  @HttpCode(200)
  resume() {
    return this.demo.resume();
  }

  @Post('speed')
  @HttpCode(200)
  speed(@Body('speed') speed: number) {
    return this.demo.speed(Number(speed));
  }

  /** Ends the active session and keeps its data (status done). */
  @Post('stop')
  @HttpCode(200)
  stop() {
    return this.demo.stop();
  }

  /** Deletes the given session (or the active one, or every session with { all: true }) and its data. */
  @Post('reset')
  @HttpCode(200)
  reset(@Body() body: { sessionId?: string; all?: boolean }) {
    return this.demo.reset({ sessionId: body?.sessionId, all: body?.all === true });
  }
}
