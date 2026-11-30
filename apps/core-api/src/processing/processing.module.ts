import { Module } from '@nestjs/common';
import { CostsModule } from '../costs/costs.module.js';
import { DetectionModule } from '../detection/detection.module.js';
import { TranscriptionModule } from '../transcription/transcription.module.js';
import { ProcessingService } from './processing.service.js';

@Module({
  imports: [TranscriptionModule, DetectionModule, CostsModule],
  providers: [ProcessingService],
  exports: [ProcessingService],
})
export class ProcessingModule {}
