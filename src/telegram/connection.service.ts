import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Kysely, sql, type Transaction } from 'kysely';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import type { BusinessConnection } from './telegram.schema.js';
import { TelegramApi, TelegramApiError } from './telegram-api.js';

export interface Account {
  id: number;
  tenantId: number;
  telegramUserId: number;
}

const REJECTED_TTL_MS = 60_000;
const REJECTED_MAX = 1_000;
/** Begona lichkalar ogohlantirish chatini to'ldirib yubormasin. */
const REPORTED_MAX = 20;
const REPORTED_TTL_MS = 24 * 60 * 60_000;

@Injectable()
export class ConnectionService {
  private readonly logger = new Logger(ConnectionService.name);
  /** Begona ulanishning har xabarida Telegram'ga so'rov yubormaslik uchun. */
  private readonly rejectedUntil = new Map<string, number>();
  /** Telegram ID → oxirgi rad etilgan vaqt. */
  private readonly rejectedUsers = new Map<number, number>();

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(TelegramApi) private readonly api: TelegramApi,
  ) {}

  async findAllowedAccount(telegramUserId: number): Promise<Account | undefined> {
    return this.db
      .selectFrom('telegram_accounts')
      .select(['id', 'tenant_id as tenantId', 'telegram_user_id as telegramUserId'])
      .where('telegram_user_id', '=', telegramUserId)
      .where('is_allowed', '=', true)
      .executeTakeFirst();
  }

  /** Xabar kelgan ulanish qaysi ruxsat etilgan lichkaga tegishli. Begona bo'lsa, undefined. */
  async resolve(connectionId: string): Promise<Account | undefined> {
    const known = await this.db
      .selectFrom('business_connections as c')
      .innerJoin('telegram_accounts as a', 'a.id', 'c.telegram_account_id')
      .select(['a.id', 'a.tenant_id as tenantId', 'a.telegram_user_id as telegramUserId'])
      .select('a.is_allowed')
      .where('c.connection_id', '=', connectionId)
      .executeTakeFirst();
    if (known) {
      const { is_allowed, ...account } = known;
      return is_allowed ? account : undefined;
    }
    return this.discover(connectionId);
  }

  async save(
    trx: Transaction<Database>,
    account: Account,
    connection: BusinessConnection,
  ): Promise<void> {
    // Bitta lichkaning ulanishlari navbat bilan yangilanadi: faoli bitta bo'lishi kerak.
    await trx
      .selectFrom('telegram_accounts')
      .select('id')
      .where('id', '=', account.id)
      .forUpdate()
      .execute();
    if (connection.is_enabled) {
      await trx
        .updateTable('business_connections')
        .set({ is_enabled: false, updated_at: sql`now()` })
        .where('telegram_account_id', '=', account.id)
        .where('connection_id', '!=', connection.id)
        .where('is_enabled', '=', true)
        .execute();
    }
    const state = {
      is_enabled: connection.is_enabled,
      can_reply: connection.rights?.can_reply ?? false,
      user_chat_id: connection.user_chat_id,
      connected_at: new Date(connection.date * 1000),
    };
    await trx
      .insertInto('business_connections')
      .values({
        tenant_id: account.tenantId,
        telegram_account_id: account.id,
        connection_id: connection.id,
        ...state,
      })
      .onConflict((oc) =>
        oc.column('connection_id').doUpdateSet({ ...state, updated_at: sql`now()` }),
      )
      .execute();
    this.report(account, connection);
  }

  /** Oxirgi bir kunda rad etilgan lichkalar egalari. */
  recentlyRejected(): number[] {
    for (const [id, at] of this.rejectedUsers) {
      if (Date.now() - at > REPORTED_TTL_MS) this.rejectedUsers.delete(id);
    }
    return [...this.rejectedUsers.keys()];
  }

  reportRejected(telegramUserId: number): void {
    if (this.rejectedUsers.size < REPORTED_MAX || this.rejectedUsers.has(telegramUserId)) {
      this.rejectedUsers.set(telegramUserId, Date.now());
    }
    this.logger.warn(`Ruxsat etilmagan lichka rad etildi: telegram_user_id=${telegramUserId}`);
  }

  /**
   * Lichka ro'yxatga ulanishdan keyin qo'shilgan bo'lsa, Telegram `business_connection` ni qayta
   * yubormaydi. Shu sabab notanish ulanish egasini o'zimiz so'raymiz.
   */
  private async discover(connectionId: string): Promise<Account | undefined> {
    if ((this.rejectedUntil.get(connectionId) ?? 0) > Date.now()) return undefined;

    let connection: BusinessConnection;
    try {
      connection = await this.api.getBusinessConnection(connectionId);
    } catch (error) {
      // 400: bunday ulanish yo'q, qayta so'rash befoyda. Qolgan xatoda Telegram webhook'ni qaytaradi.
      if (error instanceof TelegramApiError && error.code === 400) {
        this.logger.error(`Noma'lum ulanish, xabar tashlandi: ${error.message}`);
        this.reject(connectionId);
        return undefined;
      }
      throw error;
    }
    const account = await this.findAllowedAccount(connection.user.id);
    if (!account) {
      this.reportRejected(connection.user.id);
      this.reject(connectionId);
      return undefined;
    }
    await this.db.transaction().execute((trx) => this.save(trx, account, connection));
    return account;
  }

  private reject(connectionId: string): void {
    if (this.rejectedUntil.size >= REJECTED_MAX) this.rejectedUntil.clear();
    this.rejectedUntil.set(connectionId, Date.now() + REJECTED_TTL_MS);
  }

  private report(account: Account, connection: BusinessConnection): void {
    if (!connection.is_enabled) {
      this.logger.warn(`Lichka uzildi: account=${account.id}`);
    } else if (!connection.rights?.can_reply) {
      this.logger.warn(`Lichka ulandi, lekin javob berish huquqi yo'q: account=${account.id}`);
    } else {
      this.logger.log(`Lichka ulandi: account=${account.id}`);
    }
  }
}
