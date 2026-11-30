import { Module } from '@nestjs/common';
import { DemoModule } from '../demo/demo.module.js';
import { UploadsController } from './uploads.controller.js';

@Module({
  imports: [DemoModule],
  controllers: [UploadsController],
})
export class UploadsModule {}
