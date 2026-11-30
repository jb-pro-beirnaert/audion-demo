// Second entry point of core-api: the BullMQ worker (transcription, detection ticks).
// Same code and image as the API, no HTTP server; run several to scale (specs/v2).
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker/worker.module.js';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  new Logger('Worker').log('BullMQ worker started');
}
await bootstrap();
