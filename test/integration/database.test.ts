import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, createMigrator } from '../../src/database/database.js';
import type { Database } from '../../src/database/schema.js';
import { createTestDatabase } from '../helpers/database.js';

const TELEGRAM_ID = 2 ** 52 - 1;
const now = new Date('2026-01-01T00:00:00Z');

let db: Kysely<Database>;
let drop: () => Promise<void>;
let tenantId: number;
let accountId: number;

beforeAll(async () => {
  const testDb = await createTestDatabase();
  drop = testDb.drop;
  db = createDatabase(testDb.url, () => undefined);
  const { error } = await createMigrator(db).migrateToLatest();
  if (error) throw error;
  tenantId = (
    await db
      .insertInto('tenants')
      .values({ name: 'Test', amo_subdomain: 'test', amojo_id: null, amo_scope_id: null })
      .returning('id')
      .executeTakeFirstOrThrow()
  ).id;
  accountId = await addAccount(TELEGRAM_ID);
});

afterAll(async () => {
  await db?.destroy();
  await drop?.();
});

const addAccount = async (telegramUserId: number): Promise<number> =>
  (
    await db
      .insertInto('telegram_accounts')
      .values({
        tenant_id: tenantId,
        telegram_user_id: telegramUserId,
        label: 'Lichka',
        amo_user_id: null,
        amojo_user_id: null,
        amo_source_id: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow()
  ).id;

const addConnection = (connectionId: string, isEnabled: boolean) =>
  db
    .insertInto('business_connections')
    .values({
      tenant_id: tenantId,
      telegram_account_id: accountId,
      connection_id: connectionId,
      user_chat_id: TELEGRAM_ID,
      is_enabled: isEnabled,
      can_reply: true,
      connected_at: now,
    })
    .execute();

const addConversation = async (account: number, chatId: number): Promise<number> =>
  (
    await db
      .insertInto('conversations')
      .values({
        tenant_id: tenantId,
        telegram_account_id: account,
        chat_id: chatId,
        amo_chat_id: null,
        last_incoming_at: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow()
  ).id;

const addMessage = (conversationId: number, telegramId: number | null, amoId: string | null) =>
  db
    .insertInto('messages')
    .values({
      tenant_id: tenantId,
      conversation_id: conversationId,
      origin: 'client',
      type: 'text',
      telegram_message_id: telegramId,
      amo_message_id: amoId,
      content_enc: null,
      error_code: null,
      sent_at: now,
      edited_at: null,
      deleted_at: null,
    })
    .execute();

describe('migratsiya va cheklovlar', () => {
  it("qayta ishga tushirilsa hech narsa o'zgarmaydi", async () => {
    const { error, results } = await createMigrator(db).migrateToLatest();
    expect(error).toBeUndefined();
    expect(results).toEqual([]);
  });

  it("52 bitli Telegram ID number bo'lib qaytadi", async () => {
    const row = await db
      .selectFrom('telegram_accounts')
      .select('telegram_user_id')
      .where('id', '=', accountId)
      .executeTakeFirstOrThrow();
    expect(row.telegram_user_id).toBe(TELEGRAM_ID);
  });

  it('bitta lichkada faqat bitta faol ulanish, eskilari tarixda qoladi', async () => {
    await addConnection('eski', false);
    await addConnection('yangi', true);
    await expect(addConnection('ortiqcha', true)).rejects.toThrow('business_connections_one_enabled');
  });

  it('suhbat kaliti: lichka + chat_id', async () => {
    const secondAccount = await addAccount(1);
    await addConversation(accountId, 100);
    await addConversation(secondAccount, 100);
    await expect(addConversation(accountId, 100)).rejects.toThrow('duplicate key');
  });

  it('bir xabar ikki marta yozilmaydi', async () => {
    const conversation = await addConversation(accountId, 200);
    const amoId = '0371a0ff-b78a-4c7b-8538-a7d547e10692';
    await addMessage(conversation, 1, null);
    await addMessage(conversation, null, amoId);
    await expect(addMessage(conversation, 1, null)).rejects.toThrow('duplicate key');
    await expect(addMessage(conversation, 2, amoId)).rejects.toThrow('duplicate key');
    await expect(addMessage(conversation, null, null)).rejects.toThrow('check constraint');
  });

  it('bir webhook ikki marta yozilmaydi', async () => {
    const add = (source: 'telegram' | 'amocrm') =>
      db
        .insertInto('inbound_events')
        .values({
          tenant_id: tenantId,
          source,
          external_id: '1',
          payload_enc: null,
          processed_at: null,
        })
        .execute();
    await add('telegram');
    await add('amocrm');
    await expect(add('telegram')).rejects.toThrow('duplicate key');
  });
});
