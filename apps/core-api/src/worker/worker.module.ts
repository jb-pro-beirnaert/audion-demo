import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { sharedImports } from '../app.module.js';
import { DetectionTickProcessor } from '../detection/detection-tick.processor.js';
import { DetectionModule } from '../detection/detection.module.js';
import { TRANSCRIPTION_QUEUE } from '../queue/queues.js';
import { TranscriptionProcessor } from '../transcription/transcription.processor.js';
import { TranscriptionModule } from '../transcription/transcription.module.js';

/** BullMQ worker (src/worker.ts): processors only, no HTTP server. */
@Module({
  imports: [
    ...sharedImports,
    TranscriptionModule,
    DetectionModule,
    BullModule.registerQueue({ name: TRANSCRIPTION_QUEUE }),
  ],
  providers: [TranscriptionProcessor, DetectionTickProcessor],
})
export class WorkerModule {}
