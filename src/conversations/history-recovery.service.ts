import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { type HistoryMessage, isOwnMessage } from '../amocrm/amo-webhook.schema.js';
import { AmoWebhookService } from '../amocrm/amo-webhook.service.js';
import { AMO_CHAT, type AmoChat } from '../amocrm/chat-api.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { PeriodicTask } from '../scheduling/periodic-task.js';

const INTERVAL_MS = 5 * 60_000;
const ACTIVE_SINCE = sql<Date>`now() - interval '3 days'`;
/** amoCRM o'chiq bo'lsa, har suhbat uchun timeout kutib o'tirilmaydi. */
const MAX_CONSECUTIVE_ERRORS = 3;

/**
 * amoCRM hook'ni takrorlamaydi: servis o'chiq paytda yozilgan javob yo'qolardi. Shuning uchun faol
 * suhbatlar tarixi solishtiriladi (CLAUDE.md, 4-qaror).
 */
@Injectable()
export class HistoryRecoveryService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(HistoryRecoveryService.name);
  private readonly task = new PeriodicTask(
    () => this.recover(),
    INTERVAL_MS,
    (error) => this.logger.error(`Tarixni solishtirib bo'lmadi: ${describe(error)}`),
  );

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(AMO_CHAT) private readonly amo: AmoChat,
    @Inject(AmoWebhookService) private readonly webhooks: AmoWebhookService,
  ) {}

  onApplicationBootstrap(): void {
    this.task.start();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.task.stop();
  }

  private async recover(): Promise<void> {
    const conversations = await this.db
      .selectFrom('conversations as c')
      .innerJoin('tenants as t', 't.id', 'c.tenant_id')
      .select(['c.id', 'c.tenant_id', 'c.amo_chat_id', 't.amo_scope_id'])
      // Suhbatdan yoki backup tiklanishidan oldingi xabarlar yo'qolgan hisoblanmaydi.
      .select(sql<Date>`greatest(c.created_at, t.history_from)`.as('since'))
      .where('c.amo_chat_id', 'is not', null)
      .where('c.updated_at', '>', ACTIVE_SINCE)
      .orderBy('c.updated_at', 'desc')
      .execute();

    let errors = 0;
    for (const { id, tenant_id, amo_chat_id, since, amo_scope_id } of conversations) {
      if (this.task.stopped) return;
      try {
        const history = await this.amo.getHistory(amo_scope_id, amo_chat_id!);
        const replies = history.filter(
          (item) => isReply(item) && item.timestamp * 1000 >= since.getTime(),
        );
        const missed = await this.missing(replies);
        for (const { timestamp, message } of missed) {
          await this.webhooks.store(tenant_id, {
            conversation: { id: amo_chat_id!, client_id: undefined },
            timestamp,
            message,
          });
        }
        if (missed.length > 0) {
          this.logger.warn(`Hook'siz qolgan javoblar topildi: conversation=${id}, ${missed.length} ta`);
        }
        errors = 0;
      } catch (error) {
        this.logger.warn(`Tarix olinmadi: conversation=${id}: ${describe(error)}`);
        if (++errors >= MAX_CONSECUTIVE_ERRORS) return;
      }
    }
  }

  /** @returns bazada yo'q javoblar, eskisidan yangisiga */
  private async missing(replies: HistoryMessage[]): Promise<HistoryMessage[]> {
    if (replies.length === 0) return [];
    const known = await this.db
      .selectFrom('inbound_events')
      .select('external_id')
      .where('source', '=', 'amocrm')
      .where(
        'external_id',
        'in',
        replies.map(({ message }) => message.id),
      )
      .execute();
    const ids = new Set(known.map((event) => event.external_id));
    return replies
      .filter(({ message }) => !ids.has(message.id))
      .sort((a, b) => a.timestamp - b.timestamp);
  }
}

/** Mijozning `client_id` si bor, amoCRM foydalanuvchisiniki yo'q. */
const isReply = ({ sender, message }: HistoryMessage): boolean =>
  !sender?.client_id && !isOwnMessage(message.client_id);

const describe = (error: unknown): string => (error instanceof Error ? error.message : 'xato');
