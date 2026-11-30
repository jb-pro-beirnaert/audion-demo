import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.js';
import { CostsModule } from './costs/costs.module.js';
import { DetectionModule } from './detection/detection.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProcessingModule } from './processing/processing.module.js';
import { RecordingsModule } from './recordings/recordings.module.js';
import { SessionsModule } from './sessions/sessions.module.js';
import { TranscriptionModule } from './transcription/transcription.module.js';
import { UploadsModule } from './uploads/uploads.module.js';

@Module({
  imports: [
    // Inside Docker, Compose sets the variables; outside, the repository root .env is read.
    ConfigModule.forRoot({ isGlobal: true, envFilePath: '../../.env', validate: validateEnv }),
    PrismaModule,
    SessionsModule,
    UploadsModule,
    RecordingsModule,
    ProcessingModule,
    TranscriptionModule,
    DetectionModule,
    CostsModule,
  ],
})
export class AppModule {}
