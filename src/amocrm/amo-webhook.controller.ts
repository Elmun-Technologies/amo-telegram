import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  type RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AmoWebhookService } from './amo-webhook.service.js';
import { AMO_CHAT, type AmoChat } from './chat-api.js';

@Controller('webhooks/amocrm')
export class AmoWebhookController {
  constructor(
    @Inject(AMO_CHAT) private readonly amo: AmoChat,
    @Inject(AmoWebhookService) private readonly service: AmoWebhookService,
  ) {}

  /** amoCRM 5 soniya kutadi va hook'ni takrorlamaydi: bu yerda faqat tekshiriladi va saqlanadi. */
  @Post(':scopeId')
  @HttpCode(200)
  async receive(
    @Param('scopeId') scopeId: string,
    @Headers('x-signature') signature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
    @Body() body: unknown,
  ): Promise<void> {
    if (!request.rawBody || !this.amo.isSigned(request.rawBody, signature)) {
      throw new UnauthorizedException();
    }
    await this.service.receive(scopeId, body);
  }
}
