import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MonitorService } from '../../src/alerts/monitor.service.js';
import { MockAmoChat } from '../../src/amocrm/chat-api.js';
import { loadConfig } from '../../src/config/config.js';
import { Encryption } from '../../src/crypto/encryption.js';
import type { Database } from '../../src/database/schema.js';
import { deleteClient, findClients } from '../../src/privacy/clients.js';
import { PermanentError } from '../../src/queue/permanent-error.js';
import { listDeadLetters, retryDeadLetters } from '../../src/queue/dead-letters.js';
import { QueueService } from '../../src/queue/queue.service.js';
import { allowAccount } from '../../src/telegram/accounts.js';
import { ConnectionService } from '../../src/telegram/connection.service.js';
import { TelegramApi } from '../../src/telegram/telegram-api.js';
import { Cleanup, newDatabase, startApp, startTelegramMock } from '../helpers/app.js';
import { validEnv } from '../helpers/env.js';

vi.setConfig({ testTimeout: 20_000 });

const cleanup = new Cleanup();
const encryption = new Encryption(validEnv()['DATA_ENCRYPTION_KEY']!);
const amo = new MockAmoChat();
let db: Kysely<Database>;
let databaseUrl: string;
let app: string;
let backups: string;
let telegram: Awaited<ReturnType<typeof startTelegramMock>>;
let nextId = 9_000;
const unique = () => nextId++;

beforeAll(async () => {
  ({ url: databaseUrl, db } = await newDatabase(cleanup));
  telegram = await startTelegramMock(cleanup);
  backups = await mkdtemp(join(tmpdir(), 'backups-'));
  cleanup.add(() => rm(backups, { recursive: true }));
  app = await startApp(cleanup, databaseUrl, { telegramHost: telegram.url, amo });
});
afterAll(() => cleanup.run());
beforeEach(() => vi.restoreAllMocks());

const post = async (update: object) => {
  const response = await fetch(`${app}/webhooks/telegram`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-telegram-bot-api-secret-token': validEnv()['TELEGRAM_WEBHOOK_SECRET']!,
    },
    body: JSON.stringify({ update_id: unique(), ...update }),
  });
  expect(response.status).toBe(200);
};

const connect = (owner: number, fields: object = {}) =>
  post({
    business_connection: {
      id: `conn-${owner}`,
      user: { id: owner },
      user_chat_id: owner,
      date: 1_780_000_000,
      is_enabled: true,
      rights: { can_reply: true },
      ...fields,
    },
  });

async function account(label = 'Sotuv 1') {
  const owner = unique();
  await allowAccount(db, { subdomain: 'test', telegramUserId: owner, label });
  await connect(owner);
  const write = (client: number, text: string, chat: object = {}) =>
    post({
      business_message: {
        message_id: unique(),
        business_connection_id: `conn-${owner}`,
        date: Math.floor(Date.now() / 1000),
        chat: { id: client, type: 'private', first_name: 'Ali', ...chat },
        from: { id: client },
        text,
      },
    });
  return { owner, write };
}

const messagesOf = (client: number) =>
  db
    .selectFrom('messages as m')
    .innerJoin('conversations as c', 'c.id', 'm.conversation_id')
    .select(['m.id', 'm.status', 'm.content_enc', 'c.telegram_account_id'])
    .where('c.chat_id', '=', client)
    .orderBy('m.id')
    .execute();

const delivered = (client: number, count: number) =>
  vi.waitFor(async () => {
    const messages = await messagesOf(client);
    expect(messages.filter((m) => m.status === 'delivered')).toHaveLength(count);
  }, 10_000);

/** CLI bilan bir xil: navbatga yozadi, lekin ishlamaydi. */
async function cliQueue(): Promise<QueueService> {
  const queue = new QueueService(loadConfig({ ...validEnv(), DATABASE_URL: databaseUrl }), db);
  await queue.onModuleInit();
  return queue;
}

describe('dead-letters retry', () => {
  it("yetmagan xabar navbatga qaytib amoCRM'ga boradi, bir marta", async () => {
    const { write } = await account();
    const client = unique();
    const send = vi.spyOn(amo, 'send').mockRejectedValueOnce(new PermanentError('x'));
    await write(client, 'birinchi');
    await write(client, 'ikkinchi');
    await delivered(client, 1);
    const [letter] = await listDeadLetters(db);
    expect(letter).toMatchObject({ queue: 'telegram-events' });

    const queue = await cliQueue();
    try {
      expect(await retryDeadLetters(db, queue)).toEqual({ requeued: [letter!.id], skipped: [] });
      expect(await retryDeadLetters(db, queue)).toEqual({ requeued: [], skipped: [] });
    } finally {
      await queue.beforeApplicationShutdown();
    }
    await delivered(client, 2);
    expect(send).toHaveBeenCalledTimes(3);
    expect(await listDeadLetters(db)).toEqual([]);
  });

  it("menejer javobi va mazmuni o'chirilgan ish qaytarilmaydi", async () => {
    const { id: tenant_id } = await db.selectFrom('tenants').select('id').executeTakeFirstOrThrow();
    const add = async (queue: string) => {
      const { id: eventId } = await db
        .insertInto('inbound_events')
        .values({
          tenant_id,
          source: 'amocrm',
          external_id: randomUUID(),
          payload_enc: queue === 'amocrm-events' ? encryption.encryptJson({}) : null,
          processed_at: new Date(),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .insertInto('dead_letters')
        .values({
          tenant_id,
          queue,
          inbound_event_id: eventId,
          message_id: null,
          reason: 'x',
          attempts: 10,
          job: JSON.stringify({ tenantId: tenant_id, eventId }),
          job_key: 'x',
          requeued_at: null,
        })
        .execute();
    };
    await add('amocrm-events');
    await add('telegram-events');
    const queue = await cliQueue();
    const { requeued, skipped } = await retryDeadLetters(db, queue).finally(() =>
      queue.beforeApplicationShutdown(),
    );
    expect(requeued).toEqual([]);
    expect(skipped.map(({ why }) => why)).toEqual([
      expect.stringContaining('menejer javobi'),
      expect.stringContaining('saqlash muddati'),
    ]);
    await db.deleteFrom('dead_letters').execute();
  });
});

describe("mijoz ma'lumotini o'chirish", () => {
  it("hamma lichkadagi yozishmasi ketadi, boshqa mijozniki va webhook ID'lari qoladi", async () => {
    const [first, second] = [await account(), await account('Sotuv 2')];
    const [client, other] = [unique(), unique()];
    await first.write(client, 'bir', { first_name: 'Vali', username: 'vali_uz' });
    await second.write(client, 'ikki', { first_name: 'Vali', username: 'vali_uz' });
    await first.write(other, 'begona');
    await delivered(client, 2);
    await delivered(other, 1);

    expect(await findClients(db, encryption, '@VALI')).toEqual([
      { telegramId: client, name: 'Vali @vali_uz' },
    ]);
    const before = await db.selectFrom('inbound_events').select('id').execute();
    // Chat ID olish ishi hali navbatda (60 soniyadan keyin), u ham ketishi kerak.
    expect(await jobsOf(client)).toBeGreaterThan(0);

    expect(await deleteClient(db, encryption, client)).toEqual({ conversations: 2, events: 2 });

    expect(await messagesOf(client)).toEqual([]);
    expect(await findClients(db, encryption, 'vali')).toEqual([]);
    expect(await jobsOf(client)).toBe(0);
    expect(await messagesOf(other)).toHaveLength(1);
    expect(await findClients(db, encryption, 'ali')).toContainEqual({ telegramId: other, name: 'Ali' });
    expect(await db.selectFrom('inbound_events').select('id').execute()).toHaveLength(before.length);
    // Mijoz qayta yozsa, yangi suhbat ochiladi.
    await first.write(client, 'yana');
    await delivered(client, 1);
  });

  const jobsOf = async (client: number): Promise<number> => {
    const { rows } = await sql<{ count: number }>`
      SELECT count(*) AS count FROM pgboss.job WHERE singleton_key LIKE ${`%:${client}`}
    `.execute(db);
    return rows[0]!.count;
  };

  it("amoCRM'dan kelgan javob mazmuni ham o'chadi", async () => {
    const { write } = await account();
    const client = unique();
    await write(client, 'salom');
    await delivered(client, 1);
    const { id: tenant_id } = await db.selectFrom('tenants').select('id').executeTakeFirstOrThrow();
    const amoChatId = randomUUID();
    await db.updateTable('conversations').set({ amo_chat_id: amoChatId }).where('chat_id', '=', client).execute();
    // Biri hook'dan (client_id bor), biri tarixdan (yo'q), biri begona suhbatdan.
    const conversations = [
      { id: randomUUID(), client_id: `tg-1-${client}` },
      { id: amoChatId },
      { id: randomUUID(), client_id: `tg-1-${client}1` },
    ];
    const ids: number[] = [];
    for (const conversation of conversations) {
      const reply = {
        conversation,
        timestamp: 1_780_000_000,
        message: { id: randomUUID(), type: 'text', text: 'javob' },
      };
      const { id } = await db
        .insertInto('inbound_events')
        .values({
          tenant_id,
          source: 'amocrm',
          external_id: reply.message.id,
          payload_enc: encryption.encryptJson(reply),
          processed_at: new Date(),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      ids.push(id);
    }
    expect(await deleteClient(db, encryption, client)).toEqual({ conversations: 1, events: 3 });
    const left = await db
      .selectFrom('inbound_events')
      .select('id')
      .where('id', 'in', ids)
      .where('payload_enc', 'is not', null)
      .execute();
    expect(left).toEqual([{ id: ids[2] }]);
  });
});

describe('saqlash muddati', () => {
  it("muddati o'tgan mazmun o'chadi, yozuv va yangisi qoladi", async () => {
    const { write } = await account();
    const client = unique();
    await write(client, 'eski');
    await write(client, 'yangi');
    await delivered(client, 2);
    const [old] = await messagesOf(client);
    const events = await db.selectFrom('inbound_events').select('id').orderBy('id', 'desc').limit(2).execute();
    const expired = sql<Date>`now() - interval '31 days'`;
    await db.updateTable('messages').set({ updated_at: expired }).where('id', '=', old!.id).execute();
    await sql`UPDATE inbound_events SET received_at = ${expired} WHERE id = ${events[1]!.id}`.execute(db);

    // Ishga tushganda darhol tozalaydi.
    const local = new Cleanup();
    await startApp(local, databaseUrl);
    try {
      await vi.waitFor(async () => {
        expect((await messagesOf(client)).map((m) => m.content_enc !== null)).toEqual([false, true]);
        const payloads = await db
          .selectFrom('inbound_events')
          .select(['id', 'payload_enc'])
          .where('id', 'in', events.map(({ id }) => id))
          .orderBy('id')
          .execute();
        expect(payloads.map((e) => e.payload_enc !== null)).toEqual([false, true]);
      }, 5_000);
    } finally {
      await local.run();
    }
  });
});

describe('ogohlantirish', () => {
  const config = loadConfig({ ...validEnv() });
  const alerts = () =>
    telegram.calls.filter(({ method }) => method === 'sendMessage').map(({ params }) => params);

  async function monitor(isWorking: () => boolean = () => true) {
    const api = new TelegramApi(config.TELEGRAM_BOT_TOKEN, telegram.url);
    const connections = new ConnectionService(db, api);
    const real = new QueueService(loadConfig({ ...validEnv(), DATABASE_URL: databaseUrl }), db);
    const queue = { isWorking, countLate: () => real.countLate() } as unknown as QueueService;
    const settings = { ...config, BACKUP_DIR: backups };
    return { connections, service: new MonitorService(settings, db, queue, connections, api) };
  }

  let webhook: object;
  let chatWorks: boolean;
  beforeEach(async () => {
    telegram.calls.length = 0;
    webhook = { url: 'https://crm.example.com/webhooks/telegram', pending_update_count: 0 };
    chatWorks = true;
    telegram.reply = (_params, method) => {
      if (method === 'sendMessage' && !chatWorks) return undefined;
      return { status: 200, body: { ok: true, result: method === 'getWebhookInfo' ? webhook : {} } };
    };
    await db.deleteFrom('dead_letters').execute();
    await writeFile(join(backups, 'amo-1.dump'), '');
  });

  it("hammasi joyida bo'lsa, jim", async () => {
    const { service } = await monitor();
    await service.check();
    expect(alerts()).toEqual([]);
  });

  it('lichka uzildi va qayta ulandi: alohida chatga bittadan xabar', async () => {
    const { owner } = await account('Direktor');
    const { service } = await monitor();
    await connect(owner, { is_enabled: false });
    await service.check();
    await service.check();
    expect(alerts()).toEqual([
      { chat_id: -1001234567890, text: expect.stringMatching(/^⚠️ «Direktor» lichkasi botdan uzildi/) },
    ]);
    await connect(owner);
    await service.check();
    expect(alerts()[1]).toMatchObject({ text: '✅ «Direktor» lichkasi qayta ulandi' });
  });

  it("chat ishlamay turgan bo'lsa, xabar keyingi safar yetadi", async () => {
    const { service } = await monitor(() => false);
    chatWorks = false;
    await expect(service.check()).rejects.toThrow();
    chatWorks = true;
    telegram.calls.length = 0;
    await service.check();
    expect(alerts()).toEqual([expect.objectContaining({ text: expect.stringContaining("Navbat to'xtagan") })]);
  });

  it('dead-letter, kechikkan ish, webhook, begona lichka va eski backup bitta xabarda', async () => {
    const { write } = await account();
    const client = unique();
    vi.spyOn(amo, 'send').mockRejectedValueOnce(new PermanentError('x'));
    await write(client, 'a');
    await write(client, 'b');
    await delivered(client, 1);
    await sql`UPDATE pgboss.job SET created_on = now() - interval '11 minutes' WHERE state = 'created'`.execute(db);
    webhook = { url: '', pending_update_count: 0 };
    const stale = Date.now() / 1000 - 27 * 3_600;
    await utimes(join(backups, 'amo-1.dump'), stale, stale);
    const { service, connections } = await monitor();
    connections.reportRejected(777);
    await service.check();
    expect(alerts()).toHaveLength(1);
    const text = String(alerts()[0]!['text']);
    expect(text).toContain('1 ta ish bajarilmay qoldi (telegram-events: 1)');
    expect(text).toContain('10 daqiqadan beri');
    expect(text).toContain("webhook o'rnatilmagan");
    expect(text).toContain('Telegram ID 777');
    expect(text).toContain('yangi backup olinmagan');
  });

  it("baza o'chsa ham ogohlantirish ketadi, lichkalar tuzaldi deyilmaydi", async () => {
    const local = new Cleanup();
    const lost = await newDatabase(local);
    await lost.drop();
    const api = new TelegramApi(config.TELEGRAM_BOT_TOKEN, telegram.url);
    const queue = { isWorking: () => true, countLate: async () => 0 } as unknown as QueueService;
    const service = new MonitorService(config, lost.db, queue, new ConnectionService(lost.db, api), api);
    await service.check();
    expect(alerts()).toEqual([
      { chat_id: -1001234567890, text: expect.stringMatching(/^⚠️ Baza javob bermayapti[^⚠✅]*$/) },
    ]);
    await lost.db.destroy();
  });
});
