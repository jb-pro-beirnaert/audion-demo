import { Module } from '@nestjs/common';
import { CostsModule } from '../costs/costs.module.js';
import { CounterAdsController } from './counter-ads.controller.js';
import { CounterAdsService } from './counter-ads.service.js';

@Module({
  imports: [CostsModule],
  controllers: [CounterAdsController],
  providers: [CounterAdsService],
  exports: [CounterAdsService],
})
export class CounterAdsModule {}
