import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module.js';
import { CostsModule } from '../costs/costs.module.js';
import { DETECTION_TICK_QUEUE, FINGERPRINT_QUEUE } from '../queue/queues.js';
import { DetectionController } from './detection.controller.js';
import { DetectionService } from './detection.service.js';

@Module({
  imports: [CostsModule, AnalysisModule, BullModule.registerQueue({ name: DETECTION_TICK_QUEUE }, { name: FINGERPRINT_QUEUE })],
  controllers: [DetectionController],
  providers: [DetectionService],
  exports: [DetectionService],
})
export class DetectionModule {}
