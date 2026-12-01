import { Global, Module } from '@nestjs/common';
import { CounterAdsModule } from '../counter-ads/counter-ads.module.js';
import { WatchController } from './watch.controller.js';
import { WatchService } from './watch.service.js';

// Global (edited after `nest g`): the analyst (API) and the fingerprint matcher (worker) call it.
@Global()
@Module({
  imports: [CounterAdsModule],
  providers: [WatchService],
  controllers: [WatchController],
  exports: [WatchService],
})
export class WatchModule {}
