import { Controller, Get, Post } from '@nestjs/common';
import { RecordingsService } from './recordings.service.js';

@Controller('recordings')
export class RecordingsController {
  constructor(private readonly recordings: RecordingsService) {}

  /** Recordings in Garage, grouped by collection (day) and station. */
  @Get()
  list() {
    return this.recordings.list();
  }

  /** Re-reads the bucket now (after a new import). */
  @Post('sync')
  async sync() {
    await this.recordings.sync(true);
    return this.recordings.list();
  }
}
