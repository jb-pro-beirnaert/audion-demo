import { Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Query } from '@nestjs/common';
import { SessionsService } from './sessions.service.js';

@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get()
  list() {
    return this.sessions.list();
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.get(id);
  }

  /** ?station=nrj → [[word, startMs, endMs]…]; without station → { nrj: […], rtl: […] }. */
  @Get(':id/transcript')
  transcript(@Param('id', ParseUUIDPipe) id: string, @Query('station') station?: string) {
    return this.sessions.transcript(id, station);
  }

  @Get(':id/ads')
  ads(@Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.ads(id);
  }

  /** Chunks of a station with signed Garage URLs (playback). */
  @Get(':id/stations/:station/chunks')
  chunks(@Param('id', ParseUUIDPipe) id: string, @Param('station') station: string) {
    return this.sessions.chunks(id, station);
  }

  @Get(':id/stations/:station/chunks/:index/url')
  chunkUrl(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('station') station: string,
    @Param('index', ParseIntPipe) index: number,
  ) {
    return this.sessions.chunkUrl(id, station, index);
  }
}
