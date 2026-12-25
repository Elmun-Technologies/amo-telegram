import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { type Kysely, sql, type Transaction } from 'kysely';
import { Encryption } from '../crypto/encryption.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { type QueueJobs, QueueService, TELEGRAM_EVENTS } from '../queue/queue.service.js';
import { detectSender, extractContent } from '../telegram/message.js';
import { type TelegramMessage, updateSchema } from '../telegram/telegram.schema.js';
import { AmoDeliveryService } from './amo-delivery.service.js';

interface Scope {
  tenantId: number;
  accountId: number;
  ownerId: number;
}

@Injectable()
export class TelegramEventProcessor implements OnApplicationBootstrap {
  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(Encryption) private readonly encryption: Encryption,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(AmoDeliveryService) private readonly amo: AmoDeliveryService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.work(TELEGRAM_EVENTS, (job) => this.process(job));
  }

  /** Qayta chaqirilsa ham natija bir xil: navbat ishni ikki marta berishi mumkin. */
  async process(job: QueueJobs[typeof TELEGRAM_EVENTS]): Promise<void> {
    const event = await this.db
      .selectFrom('inbound_events')
      .select(['payload_enc', 'processed_at'])
      .where('id', '=', job.eventId)
      .executeTakeFirstOrThrow();
    if (event.processed_at) return;
    if (!event.payload_enc) throw new Error('Hodisa mazmuni saqlash muddati tugab o\'chirilgan');

    const update = updateSchema.parse(this.encryption.decryptJson(event.payload_enc));
    const { telegram_user_id: ownerId } = await this.db
      .selectFrom('telegram_accounts')
      .select('telegram_user_id')
      .where('id', '=', job.accountId)
      .executeTakeFirstOrThrow();
    const scope: Scope = { tenantId: job.tenantId, accountId: job.accountId, ownerId };

    const message = update.business_message ?? update.edited_business_message;
    if (message) {
      const id = await this.db.transaction().execute((trx) => this.saveMessage(trx, scope, message));
      // Tranzaksiyadan tashqarida: tashqi so'rov paytida baza ulanishi band turmaydi.
      if (id !== undefined) await this.amo.deliver(id, message, job);
    }
    // amoCRM'dagi nusxa ataylab o'chirilmaydi.
    const deleted = update.deleted_business_messages;
    if (deleted) await this.markDeleted(scope, deleted.chat.id, deleted.message_ids);

    await this.db
      .updateTable('inbound_events')
      .set({ processed_at: sql`now()` })
      .where('id', '=', job.eventId)
      .execute();
  }

  /** @returns xabar ID'si. O'zimiz yuborgan xabar bo'lsa, undefined */
  private async saveMessage(
    trx: Transaction<Database>,
    scope: Scope,
    message: TelegramMessage,
  ): Promise<number | undefined> {
    const sender = detectSender(message, scope.ownerId);
    if (sender === 'bot') return undefined;

    const sentAt = new Date(message.date * 1000);
    const incomingAt = sender === 'client' ? sentAt : null;
    const conversation = await trx
      .insertInto('conversations')
      .values({
        tenant_id: scope.tenantId,
        telegram_account_id: scope.accountId,
        chat_id: message.chat.id,
        amo_chat_id: null,
        last_incoming_at: incomingAt,
      })
      .onConflict((oc) =>
        oc.columns(['telegram_account_id', 'chat_id']).doUpdateSet({
          // GREATEST NULL'ni tashlab ketadi: telefondan yozilgan xabar vaqtni o'zgartirmaydi.
          last_incoming_at: sql`greatest(conversations.last_incoming_at, excluded.last_incoming_at)`,
          updated_at: sql`now()`,
        }),
      )
      .returning('id')
      .executeTakeFirstOrThrow();

    const { type, ...content } = extractContent(message);
    const insert = trx.insertInto('messages').values({
      tenant_id: scope.tenantId,
      conversation_id: conversation.id,
      origin: sender,
      type,
      telegram_message_id: message.message_id,
      amo_message_id: null,
      content_enc: this.encryption.encryptJson(content),
      error_code: null,
      sent_at: sentAt,
      edited_at: message.edit_date === undefined ? null : new Date(message.edit_date * 1000),
      deleted_at: null,
    });
    // Takroriy xabar tashlanadi, faqat yangiroq tahrir mazmunni almashtiradi.
    await insert
      .onConflict((oc) =>
        oc
          .columns(['conversation_id', 'telegram_message_id'])
          .doUpdateSet((eb) => ({
            type: eb.ref('excluded.type'),
            content_enc: eb.ref('excluded.content_enc'),
            edited_at: eb.ref('excluded.edited_at'),
            updated_at: sql`now()`,
          }))
          .where(sql<boolean>`excluded.edited_at > coalesce(messages.edited_at, '-infinity')`),
      )
      .execute();
    const saved = await trx
      .selectFrom('messages')
      .select('id')
      .where('conversation_id', '=', conversation.id)
      .where('telegram_message_id', '=', message.message_id)
      .executeTakeFirstOrThrow();
    return saved.id;
  }

  private async markDeleted(
    scope: Scope,
    chatId: number,
    messageIds: number[],
  ): Promise<void> {
    if (messageIds.length === 0) return;
    await this.db
      .updateTable('messages')
      .set({ deleted_at: sql`now()`, updated_at: sql`now()` })
      .where('telegram_message_id', 'in', messageIds)
      .where('deleted_at', 'is', null)
      .where('conversation_id', 'in', (eb) =>
        eb
          .selectFrom('conversations')
          .select('id')
          .where('telegram_account_id', '=', scope.accountId)
          .where('chat_id', '=', chatId),
      )
      .execute();
  }
}
