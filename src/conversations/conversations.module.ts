import { Module } from '@nestjs/common';
import { TelegramEventProcessor } from './telegram-event.processor.js';

@Module({ providers: [TelegramEventProcessor] })
export class ConversationsModule {}
