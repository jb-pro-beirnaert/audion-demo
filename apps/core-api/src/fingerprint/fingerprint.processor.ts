import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { FINGERPRINT_QUEUE, type FingerprintJob } from '../queue/queues.js';
import { FingerprintService } from './fingerprint.service.js';

/** Learns spot fingerprints and station jingles in the background (V7). */
@Processor(FINGERPRINT_QUEUE, { concurrency: 2 })
export class FingerprintProcessor extends WorkerHost {
  constructor(private readonly fingerprints: FingerprintService) {
    super();
  }

  async process(job: Job<FingerprintJob>) {
    if (job.name === 'spot') await this.fingerprints.learnSpot(job.data.adId);
    if (job.name === 'jingle') await this.fingerprints.learnJingles(job.data.adId);
    if (job.name === 'scan-jingles' && job.data.chunkId) await this.fingerprints.scanJingles(BigInt(job.data.chunkId));
  }
}
