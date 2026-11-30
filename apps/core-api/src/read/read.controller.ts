import { timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { ReadService, type ReadFilters } from './read.service.js';

/** Only the MCP server may call the read API (x-read-token = READ_API_TOKEN). */
@Injectable()
export class ReadTokenGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(ctx: ExecutionContext) {
    const expected = Buffer.from(this.config.getOrThrow<string>('READ_API_TOKEN'));
    const given = Buffer.from(String(ctx.switchToHttp().getRequest<Request>().headers['x-read-token'] ?? ''));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new UnauthorizedException();
    return true;
  }
}

/** Read-only endpoints behind the MCP tools (GET only: nothing here can write). */
@Controller('read')
@UseGuards(ReadTokenGuard)
export class ReadController {
  constructor(private readonly read: ReadService) {}

  @Get('ads')
  ads(@Query() q: ReadFilters) {
    return this.read.ads(q);
  }

  @Get('share-of-voice')
  shareOfVoice(@Query() q: ReadFilters) {
    return this.read.shareOfVoice(q);
  }

  @Get('advertiser-history')
  advertiserHistory(@Query() q: ReadFilters) {
    return this.read.advertiserHistory(q);
  }

  @Get('ads/:id/transcript')
  transcript(@Param('id', ParseUUIDPipe) id: string) {
    return this.read.transcript(id);
  }
}
