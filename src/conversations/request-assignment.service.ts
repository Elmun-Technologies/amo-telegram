import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { AMO_REST, type AmoRestApi } from '../amocrm/rest-api.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { PeriodicTask } from '../scheduling/periodic-task.js';

const INTERVAL_MS = 60_000;
const ACTIVE_SINCE = sql<Date>`now() - interval '3 days'`;

/**
 * Yangi so'rovni lichkaga bog'langan menejer nomiga qabul qiladi (CLAUDE.md, 22-qaror).
 * Davriy tekshiruv yopilgan sdelkadan keyin ochilgan va servis o'chiq paytdagi so'rovni ham topadi.
 */
@Injectable()
export class RequestAssignmentService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RequestAssignmentService.name);
  private readonly task = new PeriodicTask(
    () => this.assign(),
    INTERVAL_MS,
    (error) => this.logger.warn(`So'rovlar biriktirilmadi: ${describe(error)}`),
  );

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(AMO_REST) private readonly rest: AmoRestApi | null,
  ) {}

  onApplicationBootstrap(): void {
    if (this.rest) this.task.start();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.task.stop();
  }

  private async assign(): Promise<void> {
    const rest = this.rest!;
    const conversations = await this.db
      .selectFrom('conversations as c')
      .innerJoin('telegram_accounts as a', 'a.id', 'c.telegram_account_id')
      .innerJoin('tenants as t', 't.id', 'c.tenant_id')
      .select(['c.amo_chat_id', 'a.amo_user_id'])
      .where('t.amo_subdomain', '=', rest.subdomain)
      .where('c.amo_chat_id', 'is not', null)
      .where('a.amo_user_id', 'is not', null)
      .where('c.updated_at', '>', ACTIVE_SINCE)
      .execute();
    if (conversations.length === 0) return;

    const managers = new Map(conversations.map((c) => [c.amo_chat_id!, c.amo_user_id!]));
    for (const { uid, chatId } of await rest.getChatRequests()) {
      const manager = chatId && managers.get(chatId);
      if (!manager || this.task.stopped) continue;
      try {
        await rest.acceptRequest(uid, manager);
      } catch (error) {
        // Menejer so'rovni shu orada o'zi qabul qilgan bo'lishi mumkin.
        this.logger.warn(`So'rov qabul qilinmadi: ${describe(error)}`);
      }
    }
  }
}

const describe = (error: unknown): string => (error instanceof Error ? error.message : 'xato');
