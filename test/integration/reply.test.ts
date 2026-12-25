import { randomUUID } from 'node:crypto';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AmoChatApi } from '../../src/amocrm/chat-api.js';
import type { Database } from '../../src/database/schema.js';
import { allowAccount } from '../../src/telegram/accounts.js';
import { AMOJO_ID, CHANNEL, isSigned, SCOPE, signHook } from '../helpers/amo.js';
import {
  Cleanup,
  newDatabase,
  type Reply,
  startApp,
  startServer,
  startTelegramMock,
} from '../helpers/app.js';
import { validEnv } from '../helpers/env.js';

// Navbat va qayta urinish kutishlari bor.
vi.setConfig({ testTimeout: 20_000 });

const cleanup = new Cleanup();
let db: Kysely<Database>;
let databaseUrl: string;
let app: string;
let amoUrl: string;
let telegram: Awaited<ReturnType<typeof startTelegramMock>>;

let nextId = 5_000;
const unique = () => nextId++;
const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Navbatdagi `sendMessage` javoblari. Bo'sh bo'lsa, xabar qabul qilinadi. */
const telegramReplies: Array<Reply | undefined> = [];
const amo = {
  statuses: [] as Array<{ id: string; body: Record<string, unknown> }>,
  statusFailures: 0,
  sent: 0,
  sendReplies: [] as Reply[],
  chats: [] as Array<Record<string, unknown>>,
  chatIds: new Map<unknown, string>(),
  history: new Map<string, object[]>(),
};

const refuse = (error_code: number, description: string, parameters?: object): Reply => ({
  status: error_code,
  body: { ok: false, error_code, description, parameters },
});

beforeAll(async () => {
  ({ url: databaseUrl, db } = await newDatabase(cleanup));
  telegram = await startTelegramMock(cleanup);
  telegram.reply = () =>
    telegramReplies.length > 0
      ? telegramReplies.shift()
      : { status: 200, body: { ok: true, result: { message_id: unique() } } };
  amoUrl = await startServer(cleanup, (request, body) => {
    if (!isSigned(request.method!, request.url!, request.headers, body)) {
      return { status: 403, body: { error: 'Invalid signature' } };
    }
    const path = request.url!.replace(`/v2/origin/custom/${SCOPE}`, '');
    const status = /^\/([^/]+)\/delivery_status$/.exec(path);
    if (status) {
      if (amo.statusFailures-- > 0) return { status: 500, body: {} };
      amo.statuses.push({ id: status[1]!, body: JSON.parse(body) as Record<string, unknown> });
      return { status: 200, body: {} };
    }
    const history = /^\/chats\/([^/]+)\/history\?limit=50$/.exec(path);
    if (history) {
      const messages = amo.history.get(history[1]!);
      return messages ? { status: 200, body: { messages } } : { status: 204, body: null };
    }
    if (path === '/chats') {
      const chat = JSON.parse(body) as Record<string, unknown>;
      amo.chats.push(chat);
      const id = amo.chatIds.get(chat['conversation_id']) ?? randomUUID();
      amo.chatIds.set(chat['conversation_id'], id);
      return { status: 200, body: { id } };
    }
    amo.sent++;
    return (
      amo.sendReplies.shift() ?? { status: 200, body: { new_message: { msgid: randomUUID() } } }
    );
  });
  app = await start();
});
afterAll(() => cleanup.run());
beforeEach(() => {
  telegram.calls.length = 0;
  telegramReplies.length = 0;
  Object.assign(amo, { statuses: [], statusFailures: 0, sent: 0, sendReplies: [], chats: [] });
});

const start = () =>
  startApp(cleanup, databaseUrl, {
    telegramHost: telegram.url,
    amo: new AmoChatApi(CHANNEL, amoUrl),
  });

const postTelegram = async (update: object) => {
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

async function postHook(payload: object, signature?: string, scope = SCOPE): Promise<number> {
  const body = JSON.stringify({ account_id: AMOJO_ID, time: nowSeconds(), ...payload });
  const response = await fetch(`${app}/webhooks/amocrm/${scope}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': signature ?? signHook(body) },
    body,
  });
  return response.status;
}

/** Ulangan lichka va mijoz yozgan suhbat. */
async function conversation({ canReply = true } = {}) {
  const sentBefore = amo.sent;
  const owner = unique();
  const client = unique();
  await allowAccount(db, { subdomain: 'mycompany', telegramUserId: owner, label: 'Sotuv 1' });
  await db.updateTable('tenants').set({ amojo_id: AMOJO_ID, amo_scope_id: SCOPE }).execute();
  const connection = (is_enabled: boolean) =>
    postTelegram({
      business_connection: {
        id: `conn-${owner}`,
        user: { id: owner },
        user_chat_id: owner,
        date: nowSeconds(),
        is_enabled,
        rights: canReply ? { can_reply: true } : {},
      },
    });
  const write = (from: number, text: string) =>
    postTelegram({
      business_message: {
        message_id: unique(),
        business_connection_id: `conn-${owner}`,
        date: nowSeconds(),
        chat: { id: client, type: 'private', first_name: 'Ali' },
        from: { id: from },
        text,
      },
    });
  await connection(true);
  await write(client, 'Savol');
  await vi.waitFor(() => expect(amo.sent).toBe(sentBefore + 1), 5_000);
  const { id: accountId } = await db
    .selectFrom('telegram_accounts')
    .select('id')
    .where('telegram_user_id', '=', owner)
    .executeTakeFirstOrThrow();

  const amoChatId = randomUUID();
  const conversationId = `tg-${accountId}-${client}`;
  const reply = (fields: object = {}, { timestamp = nowSeconds() } = {}) => ({
    message: {
      conversation: { id: amoChatId, client_id: conversationId },
      sender: { id: randomUUID() },
      timestamp,
      message: { id: randomUUID(), type: 'text', text: 'Javob', ...fields },
    },
  });
  const messages = () =>
    db
      .selectFrom('messages as m')
      .innerJoin('conversations as c', 'c.id', 'm.conversation_id')
      .select(['m.status', 'm.error_code', 'm.telegram_message_id', 'm.amo_message_id'])
      .select('c.amo_chat_id')
      .where('c.chat_id', '=', client)
      .where('m.origin', '=', 'amocrm')
      .orderBy('m.id')
      .execute();
  return { owner, client, amoChatId, conversationId, connection, write, reply, messages };
}

const sentTexts = () =>
  telegram.calls.filter((c) => c.method === 'sendMessage').map((c) => c.params['text']);
const waitStatuses = (count: number) =>
  vi.waitFor(() => expect(amo.statuses).toHaveLength(count), { timeout: 8_000, interval: 50 });
const failed = (error: string) => ({ status_code: -1, error_code: 905, error });

const expedite = (queue: string) =>
  vi.waitFor(async () => {
    const result = await sql`
      UPDATE pgboss.job SET start_after = now()
      WHERE name = ${queue} AND state IN ('retry', 'created') AND start_after > now()
    `.execute(db);
    expect(Number(result.numAffectedRows)).toBeGreaterThan(0);
  }, 5_000);

describe('amoCRM → Telegram', () => {
  it("javob shu lichka nomidan mijozga ketadi va amoCRM'da yetkazilgan bo'ladi", async () => {
    const { owner, client, amoChatId, reply, messages } = await conversation();
    const hook = reply();
    expect(await postHook(hook)).toBe(200);
    await waitStatuses(1);
    expect(telegram.calls).toEqual([
      {
        method: 'sendMessage',
        params: { business_connection_id: `conn-${owner}`, chat_id: client, text: 'Javob' },
      },
    ]);
    expect(amo.statuses[0]).toEqual({ id: hook.message.message.id, body: { status_code: 1 } });
    expect(await messages()).toEqual([
      {
        status: 'delivered',
        error_code: null,
        telegram_message_id: expect.any(Number),
        amo_message_id: hook.message.message.id,
        amo_chat_id: amoChatId,
      },
    ]);
  });

  it("imzosi noto'g'ri hook rad etiladi, begona akkaunt va boshqa hook'lar tashlanadi", async () => {
    const { reply } = await conversation();
    expect(await postHook(reply(), signHook('boshqa body'))).toBe(401);
    expect(await postHook(reply(), '')).toBe(401);
    expect(await postHook(reply(), undefined, 'begona_scope')).toBe(200);
    expect(await postHook({ action: { typing: {} } })).toBe(200);
    expect(await postHook({ message: { conversation: {} } })).toBe(200);
    const events = await db
      .selectFrom('inbound_events')
      .select('id')
      .where('source', '=', 'amocrm')
      .where('processed_at', 'is', null)
      .execute();
    expect(events).toEqual([]);
  });

  it("takroriy hook bir marta yuboriladi, javoblar tartibi saqlanadi", async () => {
    const { reply } = await conversation();
    const expected = Array.from({ length: 8 }, (_, index) => `javob ${index}`);
    for (const text of expected) {
      const hook = reply({ text });
      await postHook(hook);
      await postHook(hook);
    }
    await waitStatuses(8);
    expect(sentTexts()).toEqual(expected);
  });
});

describe('loop himoyasi', () => {
  it("telefondan yozilgan xabarning hook'i mijozga qaytib ketmaydi", async () => {
    const { owner, write, reply } = await conversation();
    const id = randomUUID();
    amo.sendReplies.push({ status: 200, body: { new_message: { msgid: id } } });
    await write(owner, 'Telefondan');
    await vi.waitFor(() => expect(amo.sent).toBe(2), 5_000);
    await postHook(reply({ id, text: 'Telefondan' }));
    await postHook(reply({ client_id: 'tg-1-2-3', text: 'Telefondan' }));
    await postHook(reply({ text: 'Haqiqiy javob' }));
    await waitStatuses(1);
    expect(sentTexts()).toEqual(['Haqiqiy javob']);
  });

  it("hook yuborish tugashidan oldin kelsa ham qaytib ketmaydi", async () => {
    const { owner, write, reply } = await conversation();
    const id = randomUUID();
    amo.sendReplies.push(
      { status: 502, body: {} },
      { status: 200, body: { new_message: { msgid: id } } },
    );
    await write(owner, 'Telefondan');
    await vi.waitFor(() => expect(amo.sent).toBe(2), 5_000);
    await postHook(reply({ id, text: 'Telefondan' }));
    await vi.waitFor(async () => {
      const { rows } = await sql`
        SELECT 1 FROM pgboss.job WHERE name = 'amocrm-events' AND state = 'retry'
      `.execute(db);
      expect(rows).toHaveLength(1);
    }, 5_000);
    await expedite('telegram-events');
    await vi.waitFor(() => expect(amo.sent).toBe(3), 5_000);
    await postHook(reply({ text: 'Keyingi javob' }));
    await waitStatuses(1);
    expect(sentTexts()).toEqual(['Keyingi javob']);
  });
});

describe('yetmagan javob', () => {
  it("24 soat o'tgan: menejer sababini ko'radi, keyingi javob to'xtamaydi", async () => {
    const { reply, messages } = await conversation();
    telegramReplies.push(refuse(400, 'Bad Request: BUSINESS_PEER_USAGE_MISSING'));
    await postHook(reply());
    await waitStatuses(1);
    expect(amo.statuses[0]?.body).toEqual(failed("24 soat o'tgan, telefondan yozing"));
    await postHook(reply());
    await waitStatuses(2);
    expect(amo.statuses[1]?.body).toEqual({ status_code: 1 });
    expect((await messages()).map((m) => [m.status, m.error_code])).toEqual([
      ['failed', 'window_closed'],
      ['delivered', null],
    ]);
  });

  it("Telegram javob bermay uzildi: qayta yuborilmaydi, menejerga noma'lum deyiladi", async () => {
    const { reply, messages } = await conversation();
    telegramReplies.push(undefined);
    await postHook(reply());
    await waitStatuses(1);
    expect(sentTexts()).toHaveLength(1);
    expect(amo.statuses[0]?.body['error']).toContain("Yetgani noma'lum");
    expect((await messages())[0]?.status).toBe('unknown');
  });

  it("jarayon yuborish paytida o'chgan: qayta ishga tushganda takrorlanmaydi", async () => {
    const { client, reply } = await conversation();
    const hook = reply();
    const { id, tenant_id } = await db
      .selectFrom('conversations')
      .select(['id', 'tenant_id'])
      .where('chat_id', '=', client)
      .executeTakeFirstOrThrow();
    await db
      .insertInto('messages')
      .values({
        tenant_id,
        conversation_id: id,
        origin: 'amocrm',
        type: 'text',
        status: 'unknown',
        telegram_message_id: null,
        amo_message_id: hook.message.message.id,
        content_enc: null,
        error_code: null,
        sent_at: new Date(),
        edited_at: null,
        deleted_at: null,
      })
      .execute();
    await postHook(hook);
    await waitStatuses(1);
    expect(sentTexts()).toEqual([]);
    expect(amo.statuses[0]?.body['error']).toContain("Yetgani noma'lum");
  });

  it('429 va 5xx: qayta uriniladi, tartib saqlanadi', async () => {
    const { reply } = await conversation();
    telegramReplies.push(refuse(429, 'Too Many Requests', { retry_after: 1 }), refuse(500, 'x'));
    await postHook(reply({ text: 'birinchi' }));
    await postHook(reply({ text: 'ikkinchi' }));
    await vi.waitFor(() => expect(sentTexts()).toHaveLength(1), 5_000);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    await expedite('amocrm-events').catch(() => undefined);
    await vi.waitFor(() => expect(sentTexts().length).toBeGreaterThanOrEqual(2), 8_000);
    await expedite('amocrm-events').catch(() => undefined);
    await waitStatuses(2);
    expect(sentTexts()).toEqual(['birinchi', 'birinchi', 'birinchi', 'ikkinchi']);
    expect(amo.statuses.map((s) => s.body)).toEqual([{ status_code: 1 }, { status_code: 1 }]);
  });

  it("urinishlar tugasa: dead_letters va menejerga xato, suhbat davom etadi", async () => {
    const { reply, messages } = await conversation();
    telegramReplies.push(refuse(502, 'x'), refuse(502, 'x'));
    await postHook(reply());
    await vi.waitFor(async () => {
      const result = await sql`
        UPDATE pgboss.job SET retry_count = 8, start_after = now()
        WHERE name = 'amocrm-events' AND state = 'retry'
      `.execute(db);
      expect(Number(result.numAffectedRows)).toBe(1);
    }, 5_000);
    await postHook(reply({ text: 'keyingi' }));
    await waitStatuses(2);
    expect(amo.statuses.map((s) => s.body['status_code']).sort()).toEqual([-1, 1]);
    expect((await messages()).map((m) => [m.status, m.error_code])).toEqual([
      ['failed', 'unavailable'],
      ['delivered', null],
    ]);
    const letters = await db
      .selectFrom('dead_letters')
      .select(['queue', 'attempts'])
      .execute();
    expect(letters).toEqual([{ queue: 'amocrm-events', attempts: 10 }]);
  });

  it("yuborib bo'lmaydigan holatlar Telegram'ga so'rovsiz tushuntiriladi", async () => {
    const { connection, reply } = await conversation();
    await postHook(reply({ type: 'contact', text: '' }));
    await postHook(reply({}, { timestamp: nowSeconds() - 7_200 }));
    await waitStatuses(2);
    await connection(false);
    await postHook(reply());
    await waitStatuses(3);
    const withoutRight = await conversation({ canReply: false });
    await postHook(withoutRight.reply());
    await waitStatuses(4);
    const unknown = reply();
    unknown.message.conversation = { id: randomUUID(), client_id: 'tg-1-999999' };
    await postHook(unknown);
    await waitStatuses(5);
    expect(sentTexts()).toEqual([]);
    const errors = amo.statuses.map((s) => String(s.body['error']));
    ['Bu turdagi', 'kechikib', 'ulanmagan', 'huquqi', "birinchi bo'lib"].forEach((part) =>
      expect(errors.some((error) => error.includes(part))).toBe(true),
    );
  });

  it("amoCRM status qabul qilmasa ham keyingi javob kutmaydi", async () => {
    const { reply } = await conversation();
    amo.statusFailures = 1;
    await postHook(reply({ text: 'A' }));
    await postHook(reply({ text: 'B' }));
    await waitStatuses(1);
    expect(sentTexts()).toEqual(['A', 'B']);
    await expedite('amocrm-statuses').catch(() => undefined);
    await waitStatuses(2);
  });
});

describe("yo'qolgan hook", () => {
  it('chat ID birinchi xabardan keyin olinadi', async () => {
    const { client, conversationId } = await conversation();
    await expedite('amocrm-chats');
    await vi.waitFor(
      async () => {
        const row = await db
          .selectFrom('conversations')
          .select('amo_chat_id')
          .where('chat_id', '=', client)
          .executeTakeFirst();
        expect(row?.amo_chat_id).toBeTruthy();
        expect(row?.amo_chat_id).toBe(amo.chatIds.get(conversationId));
      },
      { timeout: 10_000, interval: 100 },
    );
    expect(amo.chats).toContainEqual({
      conversation_id: conversationId,
      user: { id: `tg-u-${client}`, name: 'Ali' },
    });
  });

  it('servis qayta ishga tushganda tarixdan tiklanadi va faqat yetmagani yuboriladi', async () => {
    const { client, amoChatId, reply } = await conversation();
    const received = reply({ text: 'Yetib kelgan' });
    await postHook(received);
    await waitStatuses(1);
    await sql`
      UPDATE conversations SET created_at = now() - interval '1 day' WHERE chat_id = ${client}
    `.execute(db);

    const now = nowSeconds();
    const item = (text: string, timestamp: number, message: object = {}, sender: object = {}) => ({
      timestamp,
      sender: { id: randomUUID(), name: 'N', ...sender },
      message: { id: randomUUID(), type: 'text', text, media: '', file_size: 0, ...message },
    });
    amo.history.set(amoChatId, [
      item('ikkinchi', now - 10),
      item('birinchi', now - 20),
      item('Yetib kelgan', now - 30, { id: received.message.message.id }),
      item('Telefondan', now - 40, { client_id: 'tg-1-2-3' }),
      item('Mijozdan', now - 50, { client_id: 'tg-1-2-4' }, { client_id: `tg-u-${client}` }),
      item('Eskirgan', now - 7_200),
      item('Bizdan oldingi', now - 200_000),
    ]);
    await start();
    await waitStatuses(4);
    expect(sentTexts()).toEqual(['Yetib kelgan', 'birinchi', 'ikkinchi']);
    const errors = amo.statuses.map((s) => s.body['error']).filter(Boolean);
    expect(errors).toEqual([expect.stringContaining('kechikib')]);
  });

  it('backup tiklangach, undan oldingi javoblar mijozga qayta yuborilmaydi', async () => {
    const { client, amoChatId, reply } = await conversation();
    await postHook(reply({ text: 'Bog\'lash' }));
    await waitStatuses(1);
    await sql`
      UPDATE conversations SET created_at = now() - interval '1 day' WHERE chat_id = ${client}
    `.execute(db);
    const item = (text: string, secondsAgo: number) => ({
      timestamp: nowSeconds() - secondsAgo,
      sender: { id: randomUUID() },
      message: { id: randomUUID(), type: 'text', text },
    });
    amo.history.set(amoChatId, [item('Tiklashdan keyin', 5), item('Allaqachon yetgan', 60)]);
    await sql`UPDATE tenants SET history_from = now() - interval '30 seconds'`.execute(db);
    await start();
    await waitStatuses(2);
    expect(sentTexts()).toEqual(["Bog'lash", 'Tiklashdan keyin']);
    await sql`UPDATE tenants SET history_from = NULL`.execute(db);
  });
});
