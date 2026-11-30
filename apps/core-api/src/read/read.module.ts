import { Module } from '@nestjs/common';
import { ReadController, ReadTokenGuard } from './read.controller.js';
import { ReadService } from './read.service.js';

@Module({
  providers: [ReadService, ReadTokenGuard],
  controllers: [ReadController],
})
export class ReadModule {}
