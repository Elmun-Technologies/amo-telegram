import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { ConnectionService } from './connection.service.js';
import { TelegramApi } from './telegram-api.js';
import { TelegramWebhookController } from './telegram-webhook.controller.js';
import { TelegramWebhookService } from './telegram-webhook.service.js';

@Module({
  controllers: [TelegramWebhookController],
  providers: [
    {
      provide: TelegramApi,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => new TelegramApi(config.TELEGRAM_BOT_TOKEN),
    },
    ConnectionService,
    TelegramWebhookService,
  ],
  exports: [TelegramApi, ConnectionService],
})
export class TelegramModule {}
