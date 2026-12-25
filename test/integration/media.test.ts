import { randomUUID } from 'node:crypto';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindAccount } from '../../src/amocrm/bind-account.js';
import { AmoChatApi } from '../../src/amocrm/chat-api.js';
import type { ChatEvent } from '../../src/amocrm/chat-message.js';
import { AmoRestApi } from '../../src/amocrm/rest-api.js';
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

vi.setConfig({ testTimeout: 20_000 });

const SUBDOMAIN = 'mycompany';
const MANAGERS = [
  { id: 11, name: 'Anvar', amojo_id: '76fc2bea-902f-425c-9a3d-dcdac4766090' },
  { id: 12, name: 'Barno', amojo_id: 'a6b1d7c4-2f0e-4f0b-9d0c-3e1f5a7b9c11' },
  { id: 13, name: 'Yangi', amojo_id: null },
];

const cleanup = new Cleanup();
let db: Kysely<Database>;
let databaseUrl: string;
let app: string;
let rest: AmoRestApi;
let amoUrl: string;
let telegram: Awaited<ReturnType<typeof startTelegramMock>>;

let nextId = 9_000;
const unique = () => nextId++;
const nowSeconds = () => Math.floor(Date.now() / 1000);

const telegramReplies: Reply[] = [];
const amo = {
  received: [] as ChatEvent['payload'][],
  statuses: [] as Array<Record<string, unknown>>,
  files: new Map<string, Reply[]>(),
  sources: [] as Array<{ id: number; name: string; external_id: string; origin_code: string }>,
  unsorted: [] as object[],
  accepted: [] as Array<{ uid: string; body: unknown }>,
};

function handleRest(method: string, path: string, body: string): Reply {
  const json = (body ? JSON.parse(body) : undefined) as never;
  const list = (key: string, items: object[]): Reply =>
    items.length > 0
      ? { status: 200, body: { _embedded: { [key]: items } } }
      : { status: 204, body: null };
  const url = new URL(path, 'http://x');
  const accept = /^\/api\/v4\/leads\/unsorted\/([^/]+)\/accept$/.exec(url.pathname);
  if (accept) {
    amo.accepted.push({ uid: accept[1]!, body: json });
    return { status: 200, body: {} };
  }
  const source = /^\/api\/v4\/sources\/(\d+)$/.exec(url.pathname);
  if (source && method === 'PATCH') {
    Object.assign(amo.sources.find((s) => s.id === Number(source[1]))!, json);
    return { status: 200, body: {} };
  }
  switch (`${method} ${url.pathname}`) {
    case 'GET /api/v4/users':
      return list('users', MANAGERS);
    case 'GET /api/v4/sources': {
      const id = url.searchParams.get('filter[external_id]');
      return list('sources', amo.sources.filter((s) => s.external_id === id));
    }
    case 'POST /api/v4/sources':
      amo.sources.push({ ...(json as [(typeof amo.sources)[number]])[0], id: unique() });
      return list('sources', amo.sources.slice(-1));
    case 'GET /api/v4/leads/unsorted':
      expect(url.searchParams.get('filter[category][]')).toBe('chats');
      return list('unsorted', amo.unsorted);
    default:
      return { status: 404, body: {} };
  }
}

beforeAll(async () => {
  ({ url: databaseUrl, db } = await newDatabase(cleanup));
  telegram = await startTelegramMock(cleanup);
  telegram.reply = () =>
    telegramReplies.shift() ?? { status: 200, body: { ok: true, result: { message_id: unique() } } };
  amoUrl = await startServer(cleanup, (request, body) => {
    const path = request.url!;
    if (path.startsWith('/attachments/')) {
      const replies = amo.files.get(path) ?? [];
      return (replies.length > 1 ? replies.shift() : replies[0]) ?? { status: 404, body: {} };
    }
    if (path.startsWith('/api/')) {
      return request.headers.authorization === 'Bearer token'
        ? handleRest(request.method!, path, body)
        : { status: 401, body: {} };
    }
    if (!isSigned(request.method!, path, request.headers, body)) return { status: 403, body: {} };
    if (path.includes('/history')) return { status: 204, body: null };
    if (path.endsWith('/delivery_status')) {
      amo.statuses.push(JSON.parse(body) as Record<string, unknown>);
      return { status: 200, body: {} };
    }
    amo.received.push((JSON.parse(body) as ChatEvent).payload);
    return { status: 200, body: { new_message: { msgid: randomUUID() } } };
  });
  rest = new AmoRestApi(SUBDOMAIN, 'token', amoUrl);
  app = await start();
});
afterAll(() => cleanup.run());
beforeEach(() => {
  telegram.calls.length = 0;
  telegramReplies.length = 0;
  Object.assign(amo, { received: [], statuses: [], accepted: [], unsorted: [] });
});

const start = () =>
  startApp(cleanup, databaseUrl, {
    telegramHost: telegram.url,
    amo: new AmoChatApi(CHANNEL, amoUrl),
    rest,
  });

async function post(update: object): Promise<void> {
  const response = await fetch(`${app}/webhooks/telegram`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-telegram-bot-api-secret-token': validEnv()['TELEGRAM_WEBHOOK_SECRET']!,
    },
    body: JSON.stringify({ update_id: unique(), ...update }),
  });
  expect(response.status).toBe(200);
}

async function lichka(label = 'Sotuv 1', client = unique()) {
  const owner = unique();
  await allowAccount(db, { subdomain: SUBDOMAIN, telegramUserId: owner, label });
  await db.updateTable('tenants').set({ amojo_id: AMOJO_ID, amo_scope_id: SCOPE }).execute();
  await post({
    business_connection: {
      id: `conn-${owner}`,
      user: { id: owner },
      user_chat_id: owner,
      date: nowSeconds(),
      is_enabled: true,
      rights: { can_reply: true },
    },
  });
  const { id: accountId } = await db
    .selectFrom('telegram_accounts')
    .select('id')
    .where('telegram_user_id', '=', owner)
    .executeTakeFirstOrThrow();
  const message = (fields: object) => ({
    message_id: unique(),
    business_connection_id: `conn-${owner}`,
    date: nowSeconds(),
    chat: { id: client, type: 'private', first_name: 'Ali' },
    from: { id: client },
    ...fields,
  });
  /** Xabar amoCRM'ga yetguncha kutadi. */
  const write = async (fields: object, kind = 'business_message') => {
    const count = amo.received.length;
    await post({ [kind]: message(fields) });
    await vi.waitFor(() => expect(amo.received).toHaveLength(count + 1), 8_000);
    return amo.received[count]!;
  };
  return { owner, client, accountId, conversationId: `tg-${accountId}-${client}`, write };
}

/** Menejer javobi. @returns amoCRM'ga qaytgan status */
async function answer(conversationId: string, fields: object) {
  const count = amo.statuses.length;
  const body = JSON.stringify({
    account_id: AMOJO_ID,
    message: {
      conversation: { id: randomUUID(), client_id: conversationId },
      timestamp: nowSeconds(),
      message: { id: randomUUID(), type: 'picture', text: '', ...fields },
    },
  });
  const response = await fetch(`${app}/webhooks/amocrm/${SCOPE}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': signHook(body) },
    body,
  });
  expect(response.status).toBe(200);
  await vi.waitFor(() => expect(amo.statuses).toHaveLength(count + 1), 12_000);
  return amo.statuses[count]!;
}

const amoFile = (...replies: Reply[]): string => {
  const path = `/attachments/${unique()}.jpg`;
  amo.files.set(path, replies);
  return amoUrl + path;
};
const content = (text: string, type = 'image/jpeg'): Reply => ({
  status: 200,
  body: Buffer.from(text),
  headers: { 'content-type': type },
});
const sentFiles = () => telegram.calls.filter(({ method }) => method.startsWith('send'));

describe('Telegram fayli → amoCRM', () => {
  const photo = (id: string) => [{ file_id: id, file_unique_id: id, file_size: 5 }];
  const local = (link: string) => link.replace('https://crm.example.com', app);

  it("rasm o'zi bo'lib boradi, havoladan token ko'rinmaydi va fayl ochiladi", async () => {
    const { write } = await lichka();
    telegram.files.set('rasm-1', Buffer.from('RASM!'));
    const { message } = await write({ photo: photo('rasm-1'), caption: 'Izoh' });
    expect(message).toMatchObject({ type: 'picture', text: 'Izoh', file_size: 5 });
    if (message.type === 'text') throw new Error('fayl kutilgan edi');
    expect(message.media).toMatch(/^https:\/\/crm\.example\.com\/media\//);
    expect(message.media).not.toContain(validEnv()['TELEGRAM_BOT_TOKEN']);

    const response = await fetch(local(message.media));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('RASM!');
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename=photo-/);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');

    telegram.calls.length = 0;
    const head = await fetch(local(message.media), { method: 'HEAD' });
    expect([head.status, head.headers.get('content-length')]).toEqual([200, '5']);
    expect(telegram.calls).toEqual([]);
  });

  it("imzosi buzilgan havola va Telegram'da yo'q fayl: 404", async () => {
    const { write } = await lichka();
    const { message } = await write({ photo: photo('yoq-fayl') });
    if (message.type === 'text') throw new Error('fayl kutilgan edi');
    expect((await fetch(local(message.media))).status).toBe(404);
    telegram.calls.length = 0;
    expect((await fetch(`${local(message.media).slice(0, -2)}xx`)).status).toBe(404);
    expect(telegram.calls).toEqual([]);
  });

  it("izoh tahrirlansa, fayl o'z joyida qoladi", async () => {
    const { write } = await lichka();
    const id = unique();
    await write({ message_id: id, photo: photo('r'), caption: 'eski' });
    const edited = await write(
      { message_id: id, photo: photo('r'), caption: 'yangi', edit_date: nowSeconds() + 5 },
      'edited_business_message',
    );
    expect(edited.message).toMatchObject({ type: 'picture', text: 'yangi' });
  });
});

describe('amoCRM fayli → Telegram', () => {
  it.each([
    ['picture', 'sendPhoto', 'photo'],
    ['video', 'sendVideo', 'video'],
    ['voice', 'sendVoice', 'voice'],
    ['audio', 'sendAudio', 'audio'],
    ['file', 'sendDocument', 'document'],
  ])('%s → %s', async (type, method, field) => {
    const { owner, client, conversationId, write } = await lichka();
    await write({ text: 'Savol' });
    const media = amoFile(content('MAZMUN', 'application/x-test'));
    const status = await answer(conversationId, { type, media, text: 'Izoh', file_name: 'narx.pdf' });
    expect(status).toEqual({ status_code: 1 });
    expect(sentFiles()).toEqual([
      {
        method,
        params: {
          business_connection_id: `conn-${owner}`,
          chat_id: String(client),
          caption: 'Izoh',
          [field]: { name: 'narx.pdf', type: 'application/x-test', text: 'MAZMUN' },
        },
      },
    ]);
  });

  it("Telegram rasmni qabul qilmasa, fayl bo'lib ketadi. Nomi havoladan olinadi", async () => {
    const { conversationId, write } = await lichka();
    await write({ text: 'Savol' });
    telegramReplies.push({
      status: 400,
      body: { ok: false, error_code: 400, description: 'Bad Request: PHOTO_INVALID_DIMENSIONS' },
    });
    const media = amoFile(content('RASM'));
    expect(await answer(conversationId, { media })).toEqual({ status_code: 1 });
    expect(sentFiles().map(({ method }) => method)).toEqual(['sendPhoto', 'sendDocument']);
    expect(sentFiles()[1]?.params['document']).toMatchObject({ name: media.split('/').at(-1) });
  });

  it("amoCRM vaqtincha bermasa, qayta uriniladi va bir marta yuboriladi", async () => {
    const { conversationId, write } = await lichka();
    await write({ text: 'Savol' });
    const media = amoFile({ status: 503, body: {} }, content('RASM'));
    expect(await answer(conversationId, { media })).toEqual({ status_code: 1 });
    expect(sentFiles()).toHaveLength(1);
  });

  it("fayl yo'q yoki manzil begona: menejer sababini ko'radi, mijozga hech narsa ketmaydi", async () => {
    const { conversationId, write } = await lichka();
    await write({ text: 'Savol' });
    for (const media of [amoFile({ status: 404, body: {} }), 'http://localhost:1/x', 'buzuq']) {
      expect(await answer(conversationId, { media })).toEqual({
        status_code: -1,
        error_code: 905,
        error: "Fayl amoCRM'dan olinmadi, telefondan yuboring",
      });
    }
    expect(sentFiles()).toEqual([]);
  });
});

describe('bir nechta lichka', () => {
  const bind = (telegramUserId: number, amoUserId: number) =>
    bindAccount(db, rest, { subdomain: SUBDOMAIN, telegramUserId, amoUserId, channelCode: 'kod' });

  it("har biri o'z manbasi va menejeri bilan ko'rinadi, mijoz esa bitta", async () => {
    const client = unique();
    const first = await lichka('Sotuv A', client);
    const second = await lichka('Sotuv B', client);
    await bind(first.owner, 11);
    await bind(second.owner, 12);

    const incoming = [await first.write({ text: 'A' }), await second.write({ text: 'B' })];
    expect(incoming.map((m) => m.source)).toEqual([
      { external_id: `tg-${first.accountId}` },
      { external_id: `tg-${second.accountId}` },
    ]);
    expect(incoming.map((m) => m.conversation_id)).toEqual([
      first.conversationId,
      second.conversationId,
    ]);
    expect(new Set(incoming.map((m) => m.sender?.id))).toEqual(new Set([`tg-u-${client}`]));

    const fromPhone = await second.write({ text: 'Javob', from: { id: second.owner } });
    expect(fromPhone.sender?.ref_id).toBe(MANAGERS[1]!.amojo_id);

    await answer(second.conversationId, { type: 'text', text: 'CRM dan' });
    expect(sentFiles()[0]?.params['business_connection_id']).toBe(`conn-${second.owner}`);
  });

  it("qayta bog'lash manbani takrorlamaydi, nomi va menejeri yangilanadi", async () => {
    const { owner, accountId } = await lichka('Eski nom');
    await bind(owner, 11);
    await allowAccount(db, { subdomain: SUBDOMAIN, telegramUserId: owner, label: 'Yangi nom' });
    await bind(owner, 12);
    const sources = amo.sources.filter((s) => s.external_id === `tg-${accountId}`);
    expect(sources).toEqual([
      { id: expect.any(Number), external_id: `tg-${accountId}`, name: 'Yangi nom', origin_code: 'kod' },
    ]);
    const account = await db
      .selectFrom('telegram_accounts')
      .select(['amo_user_id', 'amojo_user_id', 'amo_source_id'])
      .where('id', '=', accountId)
      .executeTakeFirstOrThrow();
    expect(account).toEqual({
      amo_user_id: 12,
      amojo_user_id: MANAGERS[1]!.amojo_id,
      amo_source_id: sources[0]!.id,
    });
  });

  it("noto'g'ri menejer yoki lichka: hech narsa yaratilmaydi", async () => {
    const { owner } = await lichka();
    const before = amo.sources.length;
    await expect(bind(owner, 99)).rejects.toThrow("foydalanuvchi yo'q: 99");
    await expect(bind(owner, 13)).rejects.toThrow('Yangi: chatlar servisida');
    await expect(bind(1, 11)).rejects.toThrow("ro'yxatda yo'q: 1");
    expect(amo.sources).toHaveLength(before);
  });

  it("yangi so'rov lichka menejeriga biriktiriladi, begonasiga tegilmaydi", async () => {
    const bound = await lichka();
    await bind(bound.owner, 12);
    const free = await lichka();
    const chats: string[] = [];
    for (const { write, client } of [bound, free]) {
      await write({ text: 'Savol' });
      const id = randomUUID();
      chats.push(id);
      await sql`UPDATE conversations SET amo_chat_id = ${id} WHERE chat_id = ${client}`.execute(db);
    }
    const request = (uid: string, chat_id: string) => ({ uid, metadata: { origin: { chat_id } } });
    amo.unsorted = [
      { uid: 'notanish', metadata: null },
      request('bizniki', chats[0]!),
      request('menejersiz', chats[1]!),
      request('begona', randomUUID()),
    ];
    await start();
    await vi.waitFor(() => expect(amo.accepted).not.toEqual([]), 5_000);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(amo.accepted).toEqual([{ uid: 'bizniki', body: { user_id: 12 } }]);
  });
});
