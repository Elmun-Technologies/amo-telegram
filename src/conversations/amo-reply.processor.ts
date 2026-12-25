import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { type Kysely, sql, type Transaction } from 'kysely';
import { type AmoReply, replySchema, replyText } from '../amocrm/amo-webhook.schema.js';
import { messageBody, parseConversationId } from '../amocrm/chat-message.js';
import { Encryption } from '../crypto/encryption.js';
import { DATABASE } from '../database/database.js';
import type { Database, MessageStatus } from '../database/schema.js';
import { AmoFiles, FileRejectedError } from '../media/amo-files.js';
import { AMO_EVENTS, AMO_STATUSES, type BaseJob, QueueService } from '../queue/queue.service.js';
import type { MessageContent } from '../telegram/message.js';
import { classifySendError } from '../telegram/send-failure.js';
import { type OutgoingFile, TelegramApi, TelegramApiError } from '../telegram/telegram-api.js';
import { FAILURE_TEXTS, type ReplyFailure } from './reply-failure.js';

/** Bundan eski javob yuborilmaydi: suhbat o'zgarib ketgan bo'lishi mumkin. */
const REPLY_MAX_AGE_MS = 60 * 60_000;
/** Telefondan yozilgan xabar amoCRM'ga yuborilayotganda uning hook'i shuncha vaqt kutiladi. */
const ECHO_WINDOW = sql<Date>`now() - interval '3 minutes'`;

type Conversation = NonNullable<Awaited<ReturnType<AmoReplyProcessor['findConversation']>>>;

/** amoCRM'da yozilgan javobni mijozga xuddi shu lichka nomidan yuboradi. */
@Injectable()
export class AmoReplyProcessor implements OnApplicationBootstrap {
  private readonly logger = new Logger(AmoReplyProcessor.name);
  /** Telegram `retry_after` bergan suhbatlar. */
  private readonly pausedUntil = new Map<number, number>();

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(Encryption) private readonly encryption: Encryption,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(TelegramApi) private readonly telegram: TelegramApi,
    @Inject(AmoFiles) private readonly files: AmoFiles,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.work(
      AMO_EVENTS,
      (job) => this.process(job),
      (trx, job) => this.giveUp(trx, job),
    );
  }

  async process(job: BaseJob): Promise<void> {
    const event = await this.db
      .selectFrom('inbound_events')
      .select(['payload_enc', 'processed_at'])
      .where('id', '=', job.eventId)
      .executeTakeFirstOrThrow();
    if (event.processed_at) return;
    if (!event.payload_enc) throw new Error("Hodisa mazmuni saqlash muddati tugab o'chirilgan");
    const reply = replySchema.parse(this.encryption.decryptJson(event.payload_enc));

    const conversation = await this.findConversation(job.tenantId, reply);
    if (!conversation) return this.finish(job, 'no_conversation');
    await this.linkChat(conversation, reply);
    if (await this.isEcho(job.tenantId, conversation.id, reply)) {
      return this.markProcessed(this.db, job);
    }

    const message = await this.save(job.tenantId, conversation.id, reply);
    // Oldingi urinish yuborish paytida uzilgan: xabar yetgan bo'lishi mumkin, qayta yuborilmaydi.
    if (message.status !== 'pending') return this.finish(job, 'unknown', message.id);

    const failure = precheck(conversation, reply);
    if (failure) return this.finish(job, failure, message.id);
    await this.send(job, conversation, message.id, reply);
  }

  private async send(
    job: BaseJob,
    { id, connection_id, chat_id }: Conversation,
    messageId: number,
    reply: AmoReply,
  ): Promise<void> {
    if ((this.pausedUntil.get(id) ?? 0) > Date.now()) throw new Error('Telegram cheklovi tugamagan');
    this.pausedUntil.delete(id);

    const text = replyText(reply);
    let file: OutgoingFile | undefined;
    try {
      file = await this.fetchFile(reply, text);
    } catch (error) {
      if (error instanceof FileRejectedError) return this.finish(job, error.reason, messageId);
      throw error;
    }

    // So'rovdan oldin yoziladi: jarayon shu yerda o'chsa, keyingi urinish xabarni takrorlamaydi.
    await this.setStatus(messageId, 'unknown');
    let telegramMessageId: number;
    try {
      telegramMessageId = file
        ? await this.telegram.sendBusinessFile(connection_id!, chat_id, file)
        : await this.telegram.sendBusinessMessage(connection_id!, chat_id, text);
    } catch (error) {
      const failure = classifySendError(error);
      if (failure === 'retry') {
        await this.setStatus(messageId, 'pending');
        if (error instanceof TelegramApiError && error.retryAfter) {
          this.pausedUntil.set(id, Date.now() + error.retryAfter * 1000);
        }
        throw error;
      }
      // Xato matnida xabar mazmuni bo'lmaydi: Telegram faqat xato kodi yoki izohini qaytaradi.
      this.logger.warn(
        `Javob yuborilmadi: message=${messageId} ${failure}: ${error instanceof Error ? error.message : ''}`,
      );
      return this.finish(job, failure, messageId);
    }
    await this.finish(job, null, messageId, telegramMessageId);
  }

  /** Mijozga hali hech narsa ketmagan: bu yerdagi xato bemalol qayta uriniladi. */
  private async fetchFile(
    { message }: AmoReply,
    caption: string,
  ): Promise<OutgoingFile | undefined> {
    if (!message.media) return undefined;
    const data = await this.files.download(message.media);
    return { type: message.type, name: fileName(message.file_name, message.media), data, caption };
  }

  /** Natija, hodisaning bajarilgani va amoCRM'ga status yuborish ishi birga saqlanadi. */
  private async finish(
    job: BaseJob,
    failure: ReplyFailure | null,
    messageId?: number,
    telegramMessageId: number | null = null,
  ): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      if (messageId !== undefined) {
        await trx
          .updateTable('messages')
          .set({
            status: finalStatus(failure),
            error_code: failure,
            telegram_message_id: telegramMessageId,
            updated_at: sql`now()`,
          })
          .where('id', '=', messageId)
          .execute();
      }
      await this.complete(trx, job, failure);
    });
  }

  /** Urinishlar tugadi: menejer javobi yetmaganini bilishi shart. */
  private async giveUp(trx: Transaction<Database>, job: BaseJob): Promise<void> {
    const message = await trx
      .selectFrom('messages as m')
      .innerJoin('inbound_events as e', (join) =>
        join
          .onRef('e.tenant_id', '=', 'm.tenant_id')
          .on(sql<boolean>`e.external_id = m.amo_message_id::text`),
      )
      .select(['m.id', 'm.status'])
      .where('e.id', '=', job.eventId)
      .executeTakeFirst();
    const failure = message?.status === 'unknown' ? 'unknown' : 'unavailable';
    if (message) {
      await trx
        .updateTable('messages')
        .set({ status: finalStatus(failure), error_code: failure, updated_at: sql`now()` })
        .where('id', '=', message.id)
        .execute();
    }
    await this.complete(trx, job, failure);
  }

  private async complete(
    trx: Transaction<Database>,
    job: BaseJob,
    failure: ReplyFailure | null,
  ): Promise<void> {
    await this.markProcessed(trx, job);
    await this.queue.enqueue(trx, AMO_STATUSES, String(job.eventId), {
      ...job,
      error: failure && FAILURE_TEXTS[failure],
    });
  }

  private async markProcessed(db: Kysely<Database>, job: BaseJob): Promise<void> {
    await db
      .updateTable('inbound_events')
      .set({ processed_at: sql`now()` })
      .where('id', '=', job.eventId)
      .execute();
  }

  private findConversation(tenantId: number, { conversation }: AmoReply) {
    const ours = parseConversationId(conversation.client_id);
    return this.db
      .selectFrom('conversations as c')
      .innerJoin('telegram_accounts as a', 'a.id', 'c.telegram_account_id')
      .leftJoin('business_connections as b', (join) =>
        join.onRef('b.telegram_account_id', '=', 'a.id').on('b.is_enabled', '=', true),
      )
      .select(['c.id', 'c.chat_id', 'a.is_allowed', 'b.connection_id', 'b.can_reply'])
      .where('c.tenant_id', '=', tenantId)
      .where((eb) =>
        ours
          ? eb.and([
              eb('c.telegram_account_id', '=', ours.accountId),
              eb('c.chat_id', '=', ours.chatId),
            ])
          : eb('c.amo_chat_id', '=', conversation.id),
      )
      .executeTakeFirst();
  }

  /** Chat ID tarixni solishtirish uchun kerak, `updated_at` esa suhbat faolligini bildiradi. */
  private async linkChat({ id }: Conversation, { conversation }: AmoReply): Promise<void> {
    await this.db
      .updateTable('conversations')
      .set({ amo_chat_id: conversation.id, updated_at: sql`now()` })
      .where('id', '=', id)
      .execute();
  }

  /**
   * Telefondan yozilgan xabarni amoCRM'ga o'zimiz yuborganmiz (CLAUDE.md, 2-qaror). Hook uning
   * ID'si saqlanishidan oldin kelishi mumkin, u holda yuborish tugashi kutiladi.
   */
  private async isEcho(
    tenantId: number,
    conversationId: number,
    reply: AmoReply,
  ): Promise<boolean> {
    const known = await this.db
      .selectFrom('messages')
      .select('origin')
      .where('tenant_id', '=', tenantId)
      .where('amo_message_id', '=', reply.message.id)
      .executeTakeFirst();
    if (known) return known.origin !== 'amocrm';

    const inFlight = await this.db
      .selectFrom('messages')
      .select(['type', 'content_enc', 'telegram_message_id'])
      .where('conversation_id', '=', conversationId)
      .where('origin', '=', 'phone')
      .where('status', '=', 'pending')
      .where('created_at', '>', ECHO_WINDOW)
      .execute();
    const isSame = inFlight.some(({ type, content_enc, telegram_message_id }) => {
      const content = this.encryption.decryptJson(content_enc!) as Omit<MessageContent, 'type'>;
      const sent = messageBody({ ...content, type }, telegram_message_id!, '');
      return sent.type === reply.message.type && sent.text === (reply.message.text ?? '');
    });
    if (isSame) {
      throw new Error("Shunday xabar hozir amoCRM'ga yuborilmoqda, natijasi kutilmoqda");
    }
    return false;
  }

  private async save(tenantId: number, conversationId: number, reply: AmoReply) {
    const { type } = reply.message;
    await this.db
      .insertInto('messages')
      .values({
        tenant_id: tenantId,
        conversation_id: conversationId,
        origin: 'amocrm',
        type,
        telegram_message_id: null,
        amo_message_id: reply.message.id,
        content_enc: this.encryption.encryptJson({ text: replyText(reply) }),
        error_code: null,
        sent_at: new Date(reply.timestamp * 1000),
        edited_at: null,
        deleted_at: null,
      })
      .onConflict((oc) => oc.columns(['tenant_id', 'amo_message_id']).doNothing())
      .execute();
    return this.db
      .selectFrom('messages')
      .select(['id', 'status'])
      .where('tenant_id', '=', tenantId)
      .where('amo_message_id', '=', reply.message.id)
      .executeTakeFirstOrThrow();
  }

  private async setStatus(id: number, status: MessageStatus): Promise<void> {
    await this.db
      .updateTable('messages')
      .set({ status, updated_at: sql`now()` })
      .where('id', '=', id)
      .execute();
  }
}

function precheck(conversation: Conversation, reply: AmoReply): ReplyFailure | undefined {
  if (!conversation.is_allowed || !conversation.connection_id) return 'not_connected';
  if (!conversation.can_reply) return 'no_reply_right';
  if (!reply.message.media && !replyText(reply)) return 'unsupported';
  if (Date.now() - reply.timestamp * 1000 > REPLY_MAX_AGE_MS) return 'stale';
  return undefined;
}

function finalStatus(failure: ReplyFailure | null): MessageStatus {
  if (!failure) return 'delivered';
  return failure === 'unknown' ? 'unknown' : 'failed';
}

/** Nom hook'da bo'lmasligi mumkin, unda havoladan olinadi: Telegram turini kengaytmadan aniqlaydi. */
function fileName(name: string | undefined, link: string): string {
  return name ?? (URL.parse(link)?.pathname.split('/').at(-1) || 'fayl');
}
