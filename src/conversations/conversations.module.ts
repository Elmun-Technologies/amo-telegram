import { Module } from '@nestjs/common';
import { AmocrmModule } from '../amocrm/amocrm.module.js';
import { AmoDeliveryService } from './amo-delivery.service.js';
import { TelegramEventProcessor } from './telegram-event.processor.js';

@Module({
  imports: [AmocrmModule],
  providers: [AmoDeliveryService, TelegramEventProcessor],
})
export class ConversationsModule {}
