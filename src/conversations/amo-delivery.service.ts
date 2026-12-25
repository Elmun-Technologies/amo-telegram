import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { AMO_CHAT, type AmoChat } from '../amocrm/chat-api.js';
import { editMessage, newMessage } from '../amocrm/chat-message.js';
import { Encryption } from '../crypto/encryption.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { MediaLinks } from '../media/media-links.js';
import { AMO_CHATS, type BaseJob, QueueService } from '../queue/queue.service.js';
import type { MessageContent } from '../telegram/message.js';
import type { TelegramMessage } from '../telegram/telegram.schema.js';

const CHAT_LINK_DELAY_SECONDS = 60;

@Injectable()
export class AmoDeliveryService {
  private readonly logger = new Logger(AmoDeliveryService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(Encryption) private readonly encryption: Encryption,
    @Inject(AMO_CHAT) private readonly amo: AmoChat,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(MediaLinks) private readonly links: MediaLinks,
  ) {}

  /** Saqlangan xabarni amoCRM'ga yuboradi. Takror chaqirilsa, yetkazilgan xabar qayta ketmaydi. */
  async deliver(id: number, source: TelegramMessage, job: BaseJob): Promise<void> {
    const row = await this.load(id);
    if (row.origin === 'amocrm') return;

    const isEdit = source.edit_date !== undefined;
    const delivered = row.status === 'delivered';
    if (delivered && !isEdit) return;
    // Bazada bundan yangiroq tahrir bor: u allaqachon yuborilgan.
    if (isEdit && row.edited_at?.getTime() !== source.edit_date! * 1000) return;

    const message = {
      account: {
        id: row.account_id,
        label: row.label,
        managerAmojoId: row.amojo_user_id,
        hasSource: row.amo_source_id !== null,
      },
      chat: source.chat,
      messageId: source.message_id,
      sentAt: row.sent_at,
      content: {
        ...(this.encryption.decryptJson(row.content_enc!) as Omit<MessageContent, 'type'>),
        type: row.type,
      },
      mediaUrl: this.links.create(id),
    };
    if (delivered) {
      await this.amo.send(row.amo_scope_id, editMessage(message));
      return;
    }

    const fromClient = row.origin === 'client';
    const amoMessageId = await this.amo.send(
      row.amo_scope_id,
      newMessage({
        ...message,
        author: fromClient ? 'client' : source.is_from_offline ? 'bot' : 'manager',
        botId: this.amo.botId,
        // Menejer o'zi yozgan xabar uchun bildirishnoma ortiqcha, faqat yangi suhbat so'rov ochadi.
        silent: !fromClient && (await this.hasDelivered(row.conversation_id)),
      }),
    );
    if (!amoMessageId) this.logger.warn(`amoCRM xabar ID'sini qaytarmadi: message=${id}`);
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('messages')
        .set({ status: 'delivered', amo_message_id: amoMessageId ?? null, updated_at: sql`now()` })
        .where('id', '=', id)
        .execute();
      if (row.amo_chat_id) return;
      const { tenantId, eventId } = job;
      const conversationId = row.conversation_id;
      // amoCRM xabarni fonda qayta ishlaydi: chatni undan oldin o'zimiz yaratib qo'ymaymiz.
      await this.queue.enqueue(
        trx,
        AMO_CHATS,
        String(conversationId),
        { tenantId, eventId, conversationId },
        CHAT_LINK_DELAY_SECONDS,
      );
    });
  }

  private load(id: number) {
    return this.db
      .selectFrom('messages as m')
      .innerJoin('conversations as c', 'c.id', 'm.conversation_id')
      .innerJoin('telegram_accounts as a', 'a.id', 'c.telegram_account_id')
      .innerJoin('tenants as t', 't.id', 'm.tenant_id')
      .select(['m.origin', 'm.status', 'm.sent_at', 'm.edited_at', 'm.content_enc'])
      .select(['m.type', 'm.conversation_id', 'c.amo_chat_id', 'a.id as account_id', 'a.label'])
      .select(['a.amojo_user_id', 'a.amo_source_id', 't.amo_scope_id'])
      .where('m.id', '=', id)
      .executeTakeFirstOrThrow();
  }

  private async hasDelivered(conversationId: number): Promise<boolean> {
    const found = await this.db
      .selectFrom('messages')
      .select('id')
      .where('conversation_id', '=', conversationId)
      .where('status', '=', 'delivered')
      .limit(1)
      .executeTakeFirst();
    return found !== undefined;
  }
}
