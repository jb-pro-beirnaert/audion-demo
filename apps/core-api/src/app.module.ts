import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ChunksModule } from './chunks/chunks.module.js';
import { redisConnection, validateEnv } from './config/env.js';
import { CostsModule } from './costs/costs.module.js';
import { DemoModule } from './demo/demo.module.js';
import { DetectionModule } from './detection/detection.module.js';
import { EventsModule } from './events/events.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RecordingsModule } from './recordings/recordings.module.js';
import { SessionsModule } from './sessions/sessions.module.js';
import { StorageModule } from './storage/storage.module.js';
import { UploadsModule } from './uploads/uploads.module.js';
import { HealthController } from './health/health.controller.js';
import { AnalysisModule } from './analysis/analysis.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { AdsModule } from './ads/ads.module.js';
import { CounterAdsModule } from './counter-ads/counter-ads.module.js';
import { ReadModule } from './read/read.module.js';
import { ChatModule } from './chat/chat.module.js';
import { BehindTheScenesModule } from './behind-the-scenes/behind-the-scenes.module.js';
import { QuotaModule } from './quota/quota.module.js';
import { AgentRunsModule } from './agent-runs/agent-runs.module.js';
import { WatchModule } from './watch/watch.module.js';

/** Modules shared by the API (main.ts) and the worker (worker.ts). */
export const sharedImports = [
  // Inside Docker, Compose sets the variables; outside, the repository root .env is read.
  ConfigModule.forRoot({ isGlobal: true, envFilePath: '../../.env', validate: validateEnv }),
  BullModule.forRootAsync({
    inject: [ConfigService],
    useFactory: (config: ConfigService) => ({
      connection: redisConnection(config.getOrThrow<string>('REDIS_URL')),
    }),
  }),
  PrismaModule,
  StorageModule,
  EventsModule,
  CostsModule,
  QuotaModule,
  AgentRunsModule,
  WatchModule,
];

/** HTTP API: no queue processor here (they run in the worker). */
@Module({
  imports: [
    ...sharedImports,
    SessionsModule,
    UploadsModule,
    RecordingsModule,
    DetectionModule,
    ChunksModule,
    DemoModule,
    AnalysisModule,
    DashboardModule,
    AdsModule,
    CounterAdsModule,
    ReadModule,
    ChatModule,
    BehindTheScenesModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
