import { createHash, createHmac } from 'node:crypto';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AmoChatApi } from '../../src/amocrm/chat-api.js';
import type { ChatEvent } from '../../src/amocrm/chat-message.js';
import { connectChannel } from '../../src/amocrm/connect-channel.js';
import { AmoRestApi } from '../../src/amocrm/rest-api.js';
import type { Database } from '../../src/database/schema.js';
import { allowAccount } from '../../src/telegram/accounts.js';
import { Cleanup, newDatabase, startApp, startServer } from '../helpers/app.js';
import { validEnv } from '../helpers/env.js';

const cleanup = new Cleanup();
const SUBDOMAIN = 'mycompany';
const AMOJO_ID = '52e591f7-c98f-4255-8495-827210138c81';
const MANAGER = '76fc2bea-902f-425c-9a3d-dcdac4766090';
const CHANNEL = {
  id: '344a5002-f8ca-454d-af3d-396180102ac7',
  secret: 'kanal-siri',
  botId: 'f1910c7f-b1e0-4184-bd09-c7def2a9109a',
};
const SCOPE = `${CHANNEL.id}_${AMOJO_ID}`;

let db: Kysely<Database>;
let app: string;
let amoUrl: string;
/** Chat API qabul qilgan so'rovlar. `failures` navbatdagi javoblarni xatoga aylantiradi. */
const received: Array<{ path: string; body: ChatEvent }> = [];
const failures: Array<{ status: number; body: unknown }> = [];
let attempts = 0;
let nextId = 1_000;
const unique = () => nextId++;

/** Imzoni ilova kodidan mustaqil hisoblaydi. */
function isSigned(method: string, path: string, headers: Record<string, unknown>, body: string) {
  const md5 = createHash('md5').update(body).digest('hex');
  const payload = `${method}\n${md5}\n${headers['content-type']}\n${headers['date']}\n${path}`;
  const signature = createHmac('sha1', CHANNEL.secret).update(payload).digest('hex');
  const age = Math.abs(Date.now() - Date.parse(String(headers['date'])));
  return headers['content-md5'] === md5 && headers['x-signature'] === signature && age < 60_000;
}

beforeAll(async () => {
  const database = await newDatabase(cleanup);
  db = database.db;
  amoUrl = await startServer(cleanup, (request, body) => {
    const path = request.url!;
    if (path === '/api/v4/account?with=amojo_id') {
      return request.headers.authorization === 'Bearer token'
        ? { status: 200, body: { id: 1, name: 'Kompaniya', amojo_id: AMOJO_ID } }
        : { status: 401, body: { title: 'Unauthorized' } };
    }
    if (!isSigned(request.method!, path, request.headers, body)) {
      return { status: 403, body: { error: 'Invalid signature' } };
    }
    const json = JSON.parse(body) as ChatEvent & { account_id?: string };
    if (path === `/v2/origin/custom/${CHANNEL.id}/connect`) {
      return { status: 200, body: { scope_id: `${CHANNEL.id}_${json.account_id}` } };
    }
    attempts++;
    const failure = failures.shift();
    if (failure) return failure;
    received.push({ path, body: json });
    return { status: 200, body: { new_message: { msgid: crypto.randomUUID() } } };
  });
  app = await startApp(cleanup, database.url, { amo: new AmoChatApi(CHANNEL, amoUrl) });
  await connect();
});
afterAll(() => cleanup.run());
beforeEach(() => {
  received.length = 0;
  failures.length = 0;
  attempts = 0;
});

const connect = (token = 'token') =>
  connectChannel(
    db,
    SUBDOMAIN,
    new AmoRestApi(SUBDOMAIN, token, amoUrl),
    new AmoChatApi(CHANNEL, amoUrl),
  );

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

async function connectAccount(managerAmojoId: string | null = MANAGER) {
  const owner = unique();
  await allowAccount(db, { subdomain: SUBDOMAIN, telegramUserId: owner, label: 'Sotuv 1' });
  const { id } = await db
    .updateTable('telegram_accounts')
    .set({ amojo_user_id: managerAmojoId })
    .where('telegram_user_id', '=', owner)
    .returning('id')
    .executeTakeFirstOrThrow();
  await post({
    business_connection: {
      id: `conn-${owner}`,
      user: { id: owner },
      user_chat_id: owner,
      date: 1_780_000_000,
      is_enabled: true,
      rights: { can_reply: true },
    },
  });
  const client = unique();
  const message = (fields: object = {}) => ({
    message_id: unique(),
    business_connection_id: `conn-${owner}`,
    date: 1_780_000_100,
    chat: { id: client, type: 'private', first_name: 'Ali', username: 'ali' },
    from: { id: client },
    text: 'Salom',
    ...fields,
  });
  return { id, client, message, fromOwner: { from: { id: owner } } };
}

const statuses = async (accountId: number) =>
  db
    .selectFrom('messages as m')
    .innerJoin('conversations as c', 'c.id', 'm.conversation_id')
    .select(['m.status', 'm.amo_message_id'])
    .where('c.telegram_account_id', '=', accountId)
    .orderBy('m.id')
    .execute();

const idle = () =>
  vi.waitFor(
    async () => {
      const { rows } = await sql<{ busy: boolean }>`
        SELECT EXISTS (SELECT FROM pgboss.job WHERE name = 'telegram-events' AND state < 'completed') AS busy
      `.execute(db);
      expect(rows[0]?.busy).toBe(false);
    },
    { timeout: 15_000, interval: 50 },
  );

/** Qayta urinish kutish vaqtini o'tkazib yuboradi. */
const skipRetryDelay = () =>
  vi.waitFor(async () => {
    const result = await sql`
      UPDATE pgboss.job SET start_after = now() WHERE state = 'retry'
    `.execute(db);
    expect(Number(result.numAffectedRows)).toBeGreaterThan(0);
  }, 5_000);

const texts = () => received.map(({ body }) => body.payload.message.text);

describe('kanalni ulash', () => {
  it('scope_id saqlanadi, takror ulash xavfsiz', async () => {
    await expect(connect()).resolves.toMatchObject({ name: 'Kompaniya' });
    const tenants = await db.selectFrom('tenants').selectAll().execute();
    expect(tenants).toHaveLength(1);
    expect(tenants[0]).toMatchObject({
      name: 'Kompaniya',
      amo_subdomain: SUBDOMAIN,
      amojo_id: AMOJO_ID,
      amo_scope_id: SCOPE,
    });
  });

  it("token yaroqsiz bo'lsa tushunarli xato, mavjud ulanish buzilmaydi", async () => {
    await expect(connect('eskirgan')).rejects.toThrow('amoCRM account: 401 (Unauthorized)');
    const tenant = await db.selectFrom('tenants').select('amo_scope_id').executeTakeFirst();
    expect(tenant?.amo_scope_id).toBe(SCOPE);
  });
});

describe('Telegram → amoCRM', () => {
  it("mijoz xabari so'rov ochadigan qilib yuboriladi va yetkazilgan deb belgilanadi", async () => {
    const { id, client, message } = await connectAccount();
    await post({ business_message: message() });
    await idle();
    expect(received).toHaveLength(1);
    expect(received[0]?.path).toBe(`/v2/origin/custom/${SCOPE}`);
    expect(received[0]?.body).toMatchObject({
      event_type: 'new_message',
      payload: {
        conversation_id: `tg-${id}-${client}`,
        sender: { id: `tg-u-${client}`, name: 'Ali' },
        message: { type: 'text', text: 'Salom' },
        silent: false,
      },
    });
    expect(received[0]?.body.payload).not.toHaveProperty('receiver');
    expect(await statuses(id)).toEqual([
      { status: 'delivered', amo_message_id: expect.any(String) },
    ]);
  });

  it('telefondan yozilgan: menejer nomidan, faqat yangi suhbatda bildirishnoma bilan', async () => {
    const { client, message, fromOwner } = await connectAccount();
    await post({ business_message: message({ text: 'birinchi', ...fromOwner }) });
    await post({ business_message: message({ text: 'ikkinchi', ...fromOwner }) });
    await idle();
    expect(received.map(({ body }) => body.payload)).toMatchObject([
      {
        message: { text: 'birinchi' },
        silent: false,
        sender: { ref_id: MANAGER },
        receiver: { id: `tg-u-${client}`, name: 'Ali' },
      },
      { message: { text: 'ikkinchi' }, silent: true, sender: { ref_id: MANAGER } },
    ]);
  });

  it('avto-javob va menejersiz lichka: kanal boti nomidan', async () => {
    const first = await connectAccount();
    await post({ business_message: first.message({ is_from_offline: true, ...first.fromOwner }) });
    const second = await connectAccount(null);
    await post({ business_message: second.message(second.fromOwner) });
    await idle();
    expect(received.map(({ body }) => body.payload.sender?.ref_id)).toEqual([
      CHANNEL.botId,
      CHANNEL.botId,
    ]);
  });

  it("o'zimiz bot orqali yuborgan xabar amoCRM'ga qaytmaydi", async () => {
    const { message, fromOwner } = await connectAccount();
    await post({ business_message: message({ ...fromOwner, sender_business_bot: { id: 1 } }) });
    await idle();
    expect(attempts).toBe(0);
  });

  it('takroriy xabar bir marta, bir suhbat xabarlari tartib bilan yuboriladi', async () => {
    const { message } = await connectAccount();
    const expected = Array.from({ length: 10 }, (_, index) => `xabar ${index}`);
    for (const text of expected) {
      const business_message = message({ text });
      await post({ business_message });
      await post({ business_message });
    }
    await idle();
    expect(texts()).toEqual(expected);
  });

  it("tahrir xuddi shu msgid bilan yuboriladi, eskirgani yuborilmaydi", async () => {
    const { message } = await connectAccount();
    const original = message();
    const edit = (text: string, edit_date: number) =>
      post({ edited_business_message: { ...original, text, edit_date } });
    await post({ business_message: original });
    await edit('yangi', 1_780_000_300);
    await edit('kechikkan', 1_780_000_200);
    await idle();
    expect(received.map(({ body }) => [body.event_type, body.payload.message.text])).toEqual([
      ['new_message', 'Salom'],
      ['edit_message', 'yangi'],
    ]);
    expect(received[1]?.body.payload.msgid).toBe(received[0]?.body.payload.msgid);
  });

  it("biz ko'rmagan eski xabar tahrirlansa, yangi xabar bo'lib boradi", async () => {
    const { message } = await connectAccount();
    await post({ edited_business_message: message({ edit_date: 1_780_000_300 }) });
    await idle();
    expect(received[0]?.body.event_type).toBe('new_message');
  });

  it("Telegram'da o'chirilgan xabar amoCRM'da qoladi", async () => {
    const { message } = await connectAccount();
    const original = message();
    await post({ business_message: original });
    await post({
      deleted_business_messages: { ...original, message_ids: [original.message_id] },
    });
    await idle();
    expect(attempts).toBe(1);
  });
});

describe('amoCRM xatolari', () => {
  it("vaqtinchalik xato: qayta uriniladi, tartib saqlanadi, boshqa suhbat kutmaydi", async () => {
    const first = await connectAccount();
    const second = await connectAccount();
    failures.push({ status: 502, body: {} });
    await post({ business_message: first.message({ text: 'A1' }) });
    await vi.waitFor(() => expect(attempts).toBe(1), 5_000);
    await post({ business_message: first.message({ text: 'A2' }) });
    await post({ business_message: second.message({ text: 'B1' }) });
    await vi.waitFor(() => expect(texts()).toEqual(['B1']), 5_000);
    await skipRetryDelay();
    await idle();
    expect(texts()).toEqual(['B1', 'A1', 'A2']);
    expect((await statuses(first.id)).map((m) => m.status)).toEqual(['delivered', 'delivered']);
  });

  it("400: darhol dead_letters ga o'tadi, keyingi xabar yetib boradi", async () => {
    const { id, message } = await connectAccount();
    failures.push({ status: 400, body: { error: 'Bad payload' } });
    await post({ business_message: message({ text: 'yomon' }) });
    await post({ business_message: message({ text: 'yaxshi' }) });
    await idle();
    expect(texts()).toEqual(['yaxshi']);
    expect((await statuses(id)).map((m) => m.status)).toEqual(['pending', 'delivered']);
    const letters = await db.selectFrom('dead_letters').select(['reason', 'attempts']).execute();
    expect(letters).toEqual([
      { reason: 'PermanentError: amoCRM new_message: 400 (Bad payload)', attempts: 1 },
    ]);
  });
});
