import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { DETECTION_TICK_QUEUE, type DetectionTickJob } from '../queue/queues.js';
import { DetectionService } from './detection.service.js';

/** Delayed retry of a detection pass (batching interval elapsed, or a failed pass). */
@Processor(DETECTION_TICK_QUEUE, { concurrency: 4 })
export class DetectionTickProcessor extends WorkerHost {
  constructor(private readonly detection: DetectionService) {
    super();
  }

  async process(job: Job<DetectionTickJob>) {
    await this.detection.requestPass(job.data.sessionId, job.data.station);
  }
}
