import { Module } from '@nestjs/common';
import { AmocrmModule } from '../amocrm/amocrm.module.js';
import { MediaModule } from '../media/media.module.js';
import { TelegramModule } from '../telegram/telegram.module.js';
import { AmoDeliveryService } from './amo-delivery.service.js';
import { AmoReplyProcessor } from './amo-reply.processor.js';
import { AmoSyncProcessor } from './amo-sync.processor.js';
import { HistoryRecoveryService } from './history-recovery.service.js';
import { RequestAssignmentService } from './request-assignment.service.js';
import { TelegramEventProcessor } from './telegram-event.processor.js';

@Module({
  imports: [AmocrmModule, MediaModule, TelegramModule],
  providers: [
    AmoDeliveryService,
    TelegramEventProcessor,
    AmoReplyProcessor,
    AmoSyncProcessor,
    HistoryRecoveryService,
    RequestAssignmentService,
  ],
})
export class ConversationsModule {}
