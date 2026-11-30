import { Module } from '@nestjs/common';
import { CostsModule } from '../costs/costs.module.js';
import { ChatController } from './chat.controller.js';

@Module({
  imports: [CostsModule],
  controllers: [ChatController],
})
export class ChatModule {}
