import { Module } from '@nestjs/common';
import { CostsModule } from '../costs/costs.module.js';
import { DetectionController } from './detection.controller.js';
import { DetectionService } from './detection.service.js';

@Module({
  imports: [CostsModule],
  controllers: [DetectionController],
  providers: [DetectionService],
  exports: [DetectionService],
})
export class DetectionModule {}
