import { Module } from '@nestjs/common';
import { ProcessingModule } from '../processing/processing.module.js';
import { UploadsController } from './uploads.controller.js';

@Module({
  imports: [ProcessingModule],
  controllers: [UploadsController],
})
export class UploadsModule {}
