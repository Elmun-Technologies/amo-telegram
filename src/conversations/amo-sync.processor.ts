import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { AMO_CHAT, type AmoChat } from '../amocrm/chat-api.js';
import { Encryption } from '../crypto/encryption.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { AMO_CHATS, AMO_STATUSES, type QueueJobs, QueueService } from '../queue/queue.service.js';
import { updateSchema } from '../telegram/telegram.schema.js';

/** Suhbat navbatini to'smaydigan amoCRM so'rovlari: javob statusi va chat ID. */
@Injectable()
export class AmoSyncProcessor implements OnApplicationBootstrap {
  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(Encryption) private readonly encryption: Encryption,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(AMO_CHAT) private readonly amo: AmoChat,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.work(AMO_STATUSES, (job) => this.reportStatus(job));
    await this.queue.work(AMO_CHATS, (job) => this.linkChat(job));
  }

  private async reportStatus(job: QueueJobs[typeof AMO_STATUSES]): Promise<void> {
    const event = await this.event(job.eventId);
    await this.amo.setDeliveryStatus(event.amo_scope_id, event.external_id, job.error);
  }

  /**
   * amoCRM chat ID'sini faqat hook'da yoki shu so'rovda beradi. Birinchi hook yo'qolsa ham tarixni
   * solishtira olish uchun ID oldindan olinadi.
   */
  private async linkChat(job: QueueJobs[typeof AMO_CHATS]): Promise<void> {
    const conversation = await this.db
      .selectFrom('conversations')
      .select(['telegram_account_id', 'amo_chat_id'])
      .where('id', '=', job.conversationId)
      .executeTakeFirstOrThrow();
    if (conversation.amo_chat_id) return;

    const event = await this.event(job.eventId);
    const update = updateSchema.parse(this.encryption.decryptJson(event.payload_enc!));
    const chat = (update.business_message ?? update.edited_business_message)!.chat;
    const chatId = await this.amo.getChatId(
      event.amo_scope_id,
      conversation.telegram_account_id,
      chat,
    );
    await this.db
      .updateTable('conversations')
      .set({ amo_chat_id: chatId, updated_at: sql`now()` })
      .where('id', '=', job.conversationId)
      .where('amo_chat_id', 'is', null)
      .execute();
  }

  private event(id: number) {
    return this.db
      .selectFrom('inbound_events as e')
      .innerJoin('tenants as t', 't.id', 'e.tenant_id')
      .select(['e.external_id', 'e.payload_enc', 't.amo_scope_id'])
      .where('e.id', '=', id)
      .executeTakeFirstOrThrow();
  }
}
