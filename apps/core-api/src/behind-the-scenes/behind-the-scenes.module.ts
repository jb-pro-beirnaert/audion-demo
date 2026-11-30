import { Module } from '@nestjs/common';
import { BehindTheScenesService } from './behind-the-scenes.service.js';
import { BehindTheScenesController } from './behind-the-scenes.controller.js';

@Module({
  providers: [BehindTheScenesService],
  controllers: [BehindTheScenesController]
})
export class BehindTheScenesModule {}
