import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { DETECTION_TICK_QUEUE, TRANSCRIPTION_QUEUE } from '../queue/queues.js';
import { DetectionModule } from '../detection/detection.module.js';
import { RecordingsModule } from '../recordings/recordings.module.js';
import { DemoController } from './demo.controller.js';
import { DemoService } from './demo.service.js';
import { LangfuseService } from '../langfuse/langfuse.service.js';
import { IngestClient } from './ingest.client.js';

@Module({
  imports: [
    RecordingsModule,
    DetectionModule,
    BullModule.registerQueue({ name: TRANSCRIPTION_QUEUE }, { name: DETECTION_TICK_QUEUE }),
  ],
  controllers: [DemoController],
  providers: [DemoService, IngestClient, LangfuseService],
  exports: [DemoService],
})
export class DemoModule {}
