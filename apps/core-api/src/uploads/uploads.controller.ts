import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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
import { DemoService } from '../demo/demo.service.js';
import { AUDIO_EXTENSIONS } from '../recordings/recordings.service.js';
import { Buckets, StorageService } from '../storage/storage.service.js';

const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const INCOMING_DIR = join(tmpdir(), 'audion-uploads');

@Controller('uploads')
export class UploadsController {
  constructor(
    private readonly storage: StorageService,
    private readonly demo: DemoService,
  ) {}

  /** Receives an audio file, stores it in the Garage `uploads` bucket and starts a session. */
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
    const sessionId = randomUUID();
    const key = `${sessionId}/audio${extname(file.originalname).toLowerCase()}`;
    try {
      await this.storage.putFile(Buckets.uploads, key, file.path, file.mimetype || 'audio/mpeg');
    } finally {
      await rm(file.path, { force: true });
    }
    const st = (station ?? '').trim().toLowerCase() || 'upload';
    await this.demo.startUpload(sessionId, name, st, key);
    return { id: sessionId };
  }
}
