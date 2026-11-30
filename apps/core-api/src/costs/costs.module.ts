import { Module } from '@nestjs/common';
import { CostsService } from './costs.service.js';

@Module({
  providers: [CostsService],
  exports: [CostsService],
})
export class CostsModule {}
