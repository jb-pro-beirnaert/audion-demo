import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { FINGERPRINT_QUEUE } from '../queue/queues.js';
import { CostsModule } from '../costs/costs.module.js';
import { AnalysisController } from './analysis.controller.js';
import { AnalysisService } from './analysis.service.js';

@Module({
  imports: [CostsModule, BullModule.registerQueue({ name: FINGERPRINT_QUEUE })],
  controllers: [AnalysisController],
  providers: [AnalysisService],
  exports: [AnalysisService],
})
export class AnalysisModule {}
