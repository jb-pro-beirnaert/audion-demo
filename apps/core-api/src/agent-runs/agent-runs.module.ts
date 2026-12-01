import { Global, Module } from '@nestjs/common';
import { CostsModule } from '../costs/costs.module.js';
import { AgentRunsService } from './agent-runs.service.js';
import { AgentRunsController } from './agent-runs.controller.js';

// Global (edited after `nest g`): the worker records detector runs too.
@Global()
@Module({
  imports: [CostsModule],
  providers: [AgentRunsService],
  controllers: [AgentRunsController],
  exports: [AgentRunsService],
})
export class AgentRunsModule {}
