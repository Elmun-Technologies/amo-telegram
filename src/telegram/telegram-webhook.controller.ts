import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { secretsEqual } from '../crypto/secret.js';
import { TelegramWebhookService } from './telegram-webhook.service.js';

@Controller('webhooks/telegram')
export class TelegramWebhookController {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TelegramWebhookService) private readonly service: TelegramWebhookService,
  ) {}

  @Post()
  @HttpCode(200)
  async receive(
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() body: unknown,
  ): Promise<void> {
    if (!secretsEqual(secret, this.config.TELEGRAM_WEBHOOK_SECRET)) {
      throw new UnauthorizedException();
    }
    await this.service.receive(body);
  }
}
