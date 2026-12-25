import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import { Encryption } from '../crypto/encryption.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { QueueService, TELEGRAM_EVENTS } from '../queue/queue.service.js';
import { type Account, ConnectionService } from './connection.service.js';
import { isClientChat } from './message.js';
import { type BusinessConnection, envelopeSchema } from './telegram.schema.js';

@Injectable()
export class TelegramWebhookService {
  private readonly logger = new Logger(TelegramWebhookService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(Encryption) private readonly encryption: Encryption,
    @Inject(ConnectionService) private readonly connections: ConnectionService,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  /** Xato otilsa, Telegram yangilanishni qayta yuboradi. Oddiy qaytish = qabul qilindi. */
  async receive(body: unknown): Promise<void> {
    const parsed = envelopeSchema.safeParse(body);
    if (!parsed.success) {
      // Qayta yuborish natijani o'zgartirmaydi, faqat keyingi yangilanishlarni to'sadi.
      const paths = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
      this.logger.error(`Yangilanish formati noto'g'ri, tashlandi: ${paths}`);
      return;
    }
    const update = parsed.data;
    if (update.business_connection) {
      return this.receiveConnection(update.update_id, update.business_connection, body);
    }
    const target =
      update.business_message ??
      update.edited_business_message ??
      update.deleted_business_messages;
    if (!target) return;

    const account = await this.connections.resolve(target.business_connection_id);
    if (!account || !isClientChat(target.chat, account.telegramUserId)) return;

    await this.db.transaction().execute(async (trx) => {
      const eventId = await this.storeEvent(trx, account, update.update_id, body, null);
      if (eventId === undefined) return;
      await this.queue.enqueue(trx, TELEGRAM_EVENTS, `${account.id}:${target.chat.id}`, {
        tenantId: account.tenantId,
        accountId: account.id,
        eventId,
      });
    });
  }

  private async receiveConnection(
    updateId: number,
    connection: BusinessConnection,
    body: unknown,
  ): Promise<void> {
    const account = await this.connections.findAllowedAccount(connection.user.id);
    if (!account) return this.connections.reportRejected(connection.user.id);

    // Navbatsiz: shu lichkaning keyingi xabari allaqachon yangi ulanish bilan kelishi mumkin.
    await this.db.transaction().execute(async (trx) => {
      const eventId = await this.storeEvent(trx, account, updateId, body, new Date());
      if (eventId !== undefined) await this.connections.save(trx, account, connection);
    });
  }

  /** @returns takroriy yangilanish bo'lsa, undefined */
  private async storeEvent(
    trx: Transaction<Database>,
    account: Account,
    updateId: number,
    body: unknown,
    processedAt: Date | null,
  ): Promise<number | undefined> {
    const event = await trx
      .insertInto('inbound_events')
      .values({
        tenant_id: account.tenantId,
        source: 'telegram',
        external_id: String(updateId),
        payload_enc: this.encryption.encryptJson(body),
        processed_at: processedAt,
      })
      .onConflict((oc) => oc.columns(['source', 'external_id']).doNothing())
      .returning('id')
      .executeTakeFirst();
    return event?.id;
  }
}
