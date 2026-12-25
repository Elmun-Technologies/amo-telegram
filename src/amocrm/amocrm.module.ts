import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { AmoWebhookController } from './amo-webhook.controller.js';
import { AmoWebhookService } from './amo-webhook.service.js';
import { AMO_CHAT, type AmoChat, AmoChatApi, MockAmoChat } from './chat-api.js';

@Module({
  controllers: [AmoWebhookController],
  providers: [
    AmoWebhookService,
    {
      provide: AMO_CHAT,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): AmoChat =>
        config.AMO_MODE === 'live'
          ? new AmoChatApi({
              id: config.AMO_CHANNEL_ID,
              secret: config.AMO_CHANNEL_SECRET,
              botId: config.AMO_CHANNEL_BOT_ID,
            })
          : new MockAmoChat(),
    },
  ],
  exports: [AMO_CHAT, AmoWebhookService],
})
export class AmocrmModule {}
