import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { extname, join } from 'node:path';
import {
  BadRequestException,
  Body,
  Controller,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { PrismaService } from '../prisma/prisma.service.js';
import { ProcessingService } from '../processing/processing.service.js';

export const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'];
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

// Read at import time: the interceptor options are static. Validated again at startup.
const UPLOADS_DIR = process.env.UPLOADS_DIR ?? '/data/uploads';
const INCOMING_DIR = join(UPLOADS_DIR, 'incoming');

@Controller('uploads')
export class UploadsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly processing: ProcessingService,
  ) {}

  /** Receives an audio file, stores it in the shared volume and starts processing it. */
  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          mkdirSync(INCOMING_DIR, { recursive: true });
          cb(null, INCOMING_DIR);
        },
        filename: (_req, file, cb) => cb(null, `${randomUUID()}${extname(file.originalname)}`),
      }),
      limits: { fileSize: MAX_UPLOAD_BYTES },
      fileFilter: (_req, file, cb) =>
        cb(null, AUDIO_EXTENSIONS.includes(extname(file.originalname).toLowerCase())),
    }),
  )
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @Body('station') station?: string) {
    if (!file) {
      throw new BadRequestException(`An audio file is required (${AUDIO_EXTENSIONS.join(', ')})`);
    }
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const session = await this.prisma.demoSession.create({
      data: {
        mode: 'upload',
        station: (station ?? '').trim().toLowerCase() || 'upload',
        sourceName: name,
        audioPath: file.path,
      },
    });
    const dir = join(UPLOADS_DIR, session.id);
    const audioPath = join(dir, `audio${extname(file.originalname).toLowerCase()}`);
    try {
      await mkdir(dir, { recursive: true });
      await rename(file.path, audioPath);
    } catch (err) {
      await rm(file.path, { force: true });
      await this.prisma.demoSession.delete({ where: { id: session.id } });
      throw err;
    }
    await this.prisma.demoSession.update({ where: { id: session.id }, data: { audioPath } });
    this.processing.start(session.id);
    return { id: session.id };
  }
}
