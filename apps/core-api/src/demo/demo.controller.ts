import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { DemoService, type StartRecordings } from './demo.service.js';

/** Demo control panel (specs/v2): start, pause, resume, speed, reset. */
@Controller('demo')
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  @Get('state')
  state() {
    return this.demo.state();
  }

  /** Recordings mode: { collection, stations: [1 to 4], speed }. Upload mode goes through POST /uploads. */
  @Post('start')
  @HttpCode(200)
  start(@Body() body: StartRecordings) {
    return this.demo.startRecordings(body);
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

  /** Deletes the given session (or the active one) with its data. */
  @Post('reset')
  @HttpCode(200)
  reset(@Body('sessionId') sessionId?: string) {
    return this.demo.reset(sessionId);
  }
}
