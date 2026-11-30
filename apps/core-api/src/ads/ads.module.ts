import { Module } from '@nestjs/common';
import { AnalysisModule } from '../analysis/analysis.module.js';
import { AdsController } from './ads.controller.js';
import { AdsService } from './ads.service.js';

@Module({
  imports: [AnalysisModule],
  controllers: [AdsController],
  providers: [AdsService],
})
export class AdsModule {}
