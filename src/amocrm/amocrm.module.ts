import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { AmoWebhookController } from './amo-webhook.controller.js';
import { AmoWebhookService } from './amo-webhook.service.js';
import { AMO_CHAT, type AmoChat, AmoChatApi, MockAmoChat } from './chat-api.js';
import { AMO_REST, AmoRestApi } from './rest-api.js';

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
    {
      provide: AMO_REST,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): AmoRestApi | null =>
        config.AMO_MODE === 'live'
          ? new AmoRestApi(config.AMO_SUBDOMAIN, config.AMO_ACCESS_TOKEN)
          : null,
    },
  ],
  exports: [AMO_CHAT, AMO_REST, AmoWebhookService],
})
export class AmocrmModule {}
