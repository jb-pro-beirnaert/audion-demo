import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CostsModule } from '../costs/costs.module.js';
import { DETECTION_TICK_QUEUE } from '../queue/queues.js';
import { DetectionController } from './detection.controller.js';
import { DetectionService } from './detection.service.js';

@Module({
  imports: [CostsModule, BullModule.registerQueue({ name: DETECTION_TICK_QUEUE })],
  controllers: [DetectionController],
  providers: [DetectionService],
  exports: [DetectionService],
})
export class DetectionModule {}
