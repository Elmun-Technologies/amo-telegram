import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import {
  BadGatewayException,
  Controller,
  Get,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Kysely } from 'kysely';
import { Encryption } from '../crypto/encryption.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import type { MessageContent } from '../telegram/message.js';
import { TelegramApi, TelegramApiError } from '../telegram/telegram-api.js';
import { fileInfo } from './file-info.js';
import { MediaLinks } from './media-links.js';

/**
 * Telegram faylini amoCRM'ga oqim qilib uzatadi. Telegram'ning o'z havolasida bot tokeni bor,
 * shuning uchun u tashqariga berilmaydi (CLAUDE.md, 8-qaror).
 */
@Controller('media')
export class MediaController {
  private readonly logger = new Logger(MediaController.name);

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(Encryption) private readonly encryption: Encryption,
    @Inject(MediaLinks) private readonly links: MediaLinks,
    @Inject(TelegramApi) private readonly telegram: TelegramApi,
  ) {}

  @Get(':token')
  async download(
    @Param('token') token: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const id = this.links.verify(token);
    const file = id === undefined ? undefined : await this.find(id);
    if (!file) throw new NotFoundException();

    // Faylni begona odam yuborgan: brauzerda bizning domen nomidan ochilmasligi kerak.
    response.attachment(file.name).set({
      'content-type': file.mime,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
    });
    if (request.method === 'HEAD') {
      if (file.size !== undefined) response.set('content-length', String(file.size));
      response.end();
      return;
    }

    const upstream = await this.open(id!, file.fileId);
    const length = upstream.headers.get('content-length');
    if (length) response.set('content-length', length);
    try {
      await pipeline(Readable.fromWeb(upstream.body as ReadableStream), response);
    } catch {
      // Sarlavhalar ketib bo'lgan: ulanish uziladi, amoCRM fayl to'liq emasligini ko'radi.
      this.logger.warn(`Fayl oxirigacha uzatilmadi: message=${id}`);
    }
  }

  private async open(id: number, fileId: string): Promise<globalThis.Response> {
    try {
      return await this.telegram.openFile(fileId);
    } catch (error) {
      this.logger.warn(
        `Fayl Telegram'dan olinmadi: message=${id}: ${error instanceof Error ? error.message : ''}`,
      );
      const gone = error instanceof TelegramApiError && (error.code === 400 || error.code === 404);
      throw gone ? new NotFoundException() : new BadGatewayException();
    }
  }

  private async find(id: number) {
    const message = await this.db
      .selectFrom('messages')
      .select(['type', 'content_enc', 'telegram_message_id'])
      .where('id', '=', id)
      .where('origin', '!=', 'amocrm')
      .executeTakeFirst();
    if (!message?.content_enc) return undefined;
    const { file } = this.encryption.decryptJson(message.content_enc) as MessageContent;
    if (!file) return undefined;
    const { name, mime } = fileInfo(message.type, file, message.telegram_message_id!);
    return { fileId: file.file_id, size: file.file_size, name, mime };
  }
}
