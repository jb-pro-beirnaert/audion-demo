import { Module } from '@nestjs/common';
import { CostsModule } from '../costs/costs.module.js';
import { SessionsController } from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

@Module({
  imports: [CostsModule],
  controllers: [SessionsController],
  providers: [SessionsService],
})
export class SessionsModule {}
