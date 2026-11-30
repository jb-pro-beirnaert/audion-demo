import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { DetectionModule } from '../detection/detection.module.js';
import { TRANSCRIPTION_QUEUE } from '../queue/queues.js';
import { ChunksController } from './chunks.controller.js';
import { ChunksService } from './chunks.service.js';

@Module({
  imports: [DetectionModule, BullModule.registerQueue({ name: TRANSCRIPTION_QUEUE })],
  controllers: [ChunksController],
  providers: [ChunksService],
  exports: [ChunksService],
})
export class ChunksModule {}
