import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Encryption } from '../../src/crypto/encryption.js';
import type { Database } from '../../src/database/schema.js';
import { allowAccount, blockAccount, listAccounts } from '../../src/telegram/accounts.js';
import { Cleanup, newDatabase, startApp, startTelegramMock } from '../helpers/app.js';
import { validEnv } from '../helpers/env.js';

const cleanup = new Cleanup();
const env = validEnv();
const encryption = new Encryption(env['DATA_ENCRYPTION_KEY']!);
const SECRET = env['TELEGRAM_WEBHOOK_SECRET']!;

let db: Kysely<Database>;
let app: string;
let telegram: Awaited<ReturnType<typeof startTelegramMock>>;
let nextId = 1_000;
const unique = () => nextId++;

beforeAll(async () => {
  const database = await newDatabase(cleanup);
  db = database.db;
  telegram = await startTelegramMock(cleanup);
  app = await startApp(cleanup, database.url, { telegramHost: telegram.url });
});
afterAll(() => cleanup.run());

const post = async (body: object, secret: string | null = SECRET): Promise<number> => {
  const response = await fetch(`${app}/webhooks/telegram`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(secret === null ? {} : { 'x-telegram-bot-api-secret-token': secret }),
    },
    body: JSON.stringify(body),
  });
  return response.status;
};

const connection = (owner: number, id: string, fields: object = {}) => ({
  id,
  user: { id: owner, is_bot: false, first_name: 'Egasi' },
  user_chat_id: owner,
  date: 1_780_000_000,
  is_enabled: true,
  rights: { can_reply: true },
  ...fields,
});

/** Har test o'z lichkasi va mijozi bilan ishlaydi. */
async function connectAccount() {
  const owner = unique();
  const connectionId = `conn-${owner}`;
  await allowAccount(db, { subdomain: 'test', telegramUserId: owner, label: 'Lichka' });
  const status = await post({
    update_id: unique(),
    business_connection: connection(owner, connectionId),
  });
  expect(status).toBe(200);
  const client = unique();
  const message = (fields: object = {}) => ({
    message_id: unique(),
    business_connection_id: connectionId,
    date: 1_780_000_100,
    chat: { id: client, type: 'private', first_name: 'Mijoz' },
    from: { id: client, is_bot: false, first_name: 'Mijoz' },
    text: 'Salom',
    ...fields,
  });
  return { owner, client, connectionId, message };
}

const messagesOf = async (owner: number) => {
  const rows = await db
    .selectFrom('messages as m')
    .innerJoin('conversations as c', 'c.id', 'm.conversation_id')
    .innerJoin('telegram_accounts as a', 'a.id', 'c.telegram_account_id')
    .select(['m.id', 'm.origin', 'm.type', 'm.telegram_message_id', 'm.content_enc'])
    .select(['m.edited_at', 'm.deleted_at', 'c.chat_id', 'c.last_incoming_at'])
    .where('a.telegram_user_id', '=', owner)
    .orderBy('m.id')
    .execute();
  return rows.map(({ content_enc, ...row }) => ({
    ...row,
    text: (encryption.decryptJson(content_enc!) as { text: string }).text,
  }));
};

const idle = () =>
  vi.waitFor(
    async () => {
      const row = await db
        .selectFrom('inbound_events')
        .select((eb) => eb.fn.countAll().as('count'))
        .where('processed_at', 'is', null)
        .executeTakeFirstOrThrow();
      expect(Number(row.count)).toBe(0);
    },
    { timeout: 10_000, interval: 50 },
  );

describe('webhook himoyasi', () => {
  it("secret noto'g'ri yoki yo'q: 401, hech narsa saqlanmaydi", async () => {
    const { owner, message } = await connectAccount();
    const update = { update_id: unique(), business_message: message() };
    expect(await post(update, 'xato')).toBe(401);
    expect(await post(update, null)).toBe(401);
    await idle();
    expect(await messagesOf(owner)).toEqual([]);
  });

  it("noto'g'ri formatdagi yangilanish navbatni to'smaydi: 200", async () => {
    expect(await post({ update_id: unique(), business_message: { chat: 1 } })).toBe(200);
    expect(await post({ update_id: unique(), message: { text: 'botga oddiy xabar' } })).toBe(200);
  });
});

describe('ulanish', () => {
  const stateOf = (owner: number) =>
    db
      .selectFrom('business_connections as c')
      .innerJoin('telegram_accounts as a', 'a.id', 'c.telegram_account_id')
      .select(['c.connection_id', 'c.is_enabled', 'c.can_reply'])
      .where('a.telegram_user_id', '=', owner)
      .orderBy('c.id')
      .execute();

  beforeEach(() => {
    telegram.calls.length = 0;
  });

  it("sozlama o'zgarib yangi connection_id kelsa, eskisi faolsizlanadi, suhbat bitta qoladi", async () => {
    const { owner, connectionId, message } = await connectAccount();
    await post({ update_id: unique(), business_message: message({ text: '1' }) });
    await post({ update_id: unique(), business_connection: connection(owner, `yangi-${owner}`) });
    await post({
      update_id: unique(),
      business_message: message({ text: '2', business_connection_id: `yangi-${owner}` }),
    });
    await idle();
    expect(await stateOf(owner)).toEqual([
      { connection_id: connectionId, is_enabled: false, can_reply: true },
      { connection_id: `yangi-${owner}`, is_enabled: true, can_reply: true },
    ]);
    const messages = await messagesOf(owner);
    expect(messages.map((m) => m.text)).toEqual(['1', '2']);
  });

  it('uzilganda faolsiz va javob berib bo\'lmaydigan holatga o\'tadi', async () => {
    const { owner, connectionId } = await connectAccount();
    await post({
      update_id: unique(),
      business_connection: connection(owner, connectionId, { is_enabled: false, rights: undefined }),
    });
    expect(await stateOf(owner)).toEqual([
      { connection_id: connectionId, is_enabled: false, can_reply: false },
    ]);
    const account = (await listAccounts(db)).find((a) => a.telegram_user_id === owner);
    expect(account).toMatchObject({ is_allowed: true, connected: false, can_reply: false });
  });

  it("begona lichka: ulanish ham, xabar ham saqlanmaydi, Telegram'dan bir marta so'raladi", async () => {
    const stranger = unique();
    const id = `begona-${stranger}`;
    telegram.reply = () => ({ status: 200, body: { ok: true, result: connection(stranger, id) } });
    const updates = [unique(), unique(), unique()];
    expect(
      await post({ update_id: updates[0], business_connection: connection(stranger, id) }),
    ).toBe(200);
    for (const update_id of updates.slice(1)) {
      const chat = { id: unique(), type: 'private' };
      const business_message = { message_id: 1, business_connection_id: id, date: 1, chat };
      expect(await post({ update_id, business_message })).toBe(200);
    }
    expect(telegram.calls).toHaveLength(1);
    expect(await stateOf(stranger)).toEqual([]);
    const events = await db
      .selectFrom('inbound_events')
      .select('id')
      .where('external_id', 'in', updates.map(String))
      .execute();
    expect(events).toEqual([]);
  });

  it("ruxsat ulanishdan keyin berilgan: ulanish Telegram'dan so'rab tiklanadi", async () => {
    const { message } = await connectAccount();
    const owner = unique();
    const id = `kech-${owner}`;
    await allowAccount(db, { subdomain: 'test', telegramUserId: owner, label: 'Kech' });
    telegram.reply = () => ({ status: 200, body: { ok: true, result: connection(owner, id) } });
    const update = { update_id: unique(), business_message: message({ business_connection_id: id }) };
    expect(await post(update)).toBe(200);
    await idle();
    expect(telegram.calls).toEqual([
      { method: 'getBusinessConnection', params: { business_connection_id: id } },
    ]);
    expect(await messagesOf(owner)).toHaveLength(1);
  });

  it("Telegram javob bermasa 500: yangilanish yo'qolmaydi, qayta kelganda saqlanadi", async () => {
    const { message } = await connectAccount();
    const owner = unique();
    const id = `uzilish-${owner}`;
    await allowAccount(db, { subdomain: 'test', telegramUserId: owner, label: 'Uzilish' });
    const update = { update_id: unique(), business_message: message({ business_connection_id: id }) };
    telegram.reply = () => ({
      status: 502,
      body: { ok: false, error_code: 502, description: 'Bad Gateway' },
    });
    expect(await post(update)).toBe(500);
    telegram.reply = () => ({ status: 200, body: { ok: true, result: connection(owner, id) } });
    expect(await post(update)).toBe(200);
    await idle();
    expect(await messagesOf(owner)).toHaveLength(1);
  });

  it('bloklangan lichka xabarlari saqlanmaydi, qayta ruxsat berilsa davom etadi', async () => {
    const { owner, message } = await connectAccount();
    expect(await blockAccount(db, owner)).toBe(true);
    await post({ update_id: unique(), business_message: message({ text: 'yashirin' }) });
    await allowAccount(db, { subdomain: 'test', telegramUserId: owner, label: 'Lichka' });
    await post({ update_id: unique(), business_message: message({ text: "ko'rinadi" }) });
    await idle();
    expect((await messagesOf(owner)).map((m) => m.text)).toEqual(["ko'rinadi"]);
    expect(await blockAccount(db, unique())).toBe(false);
  });

  it('lichka boshqa amoCRM akkauntiga jim o\'tib ketmaydi', async () => {
    const { owner } = await connectAccount();
    const other = { subdomain: 'boshqa', telegramUserId: owner, label: 'X' };
    await expect(allowAccount(db, other)).rejects.toThrow('boshqa amoCRM');
  });
});

describe('xabarlar', () => {
  it("yo'nalish: mijoz, telefon va o'zimiz yuborgan xabar", async () => {
    const { owner, client, message } = await connectAccount();
    const from = { id: owner };
    await post({ update_id: unique(), business_message: message({ text: 'mijozdan' }) });
    await post({
      update_id: unique(),
      business_message: message({ text: 'telefondan', from, date: 1_780_000_999 }),
    });
    await post({
      update_id: unique(),
      business_message: message({ text: 'botdan', from, sender_business_bot: { id: 1 } }),
    });
    await idle();
    const messages = await messagesOf(owner);
    expect(messages.map(({ origin, text }) => [origin, text])).toEqual([
      ['client', 'mijozdan'],
      ['phone', 'telefondan'],
    ]);
    // 24 soatlik oyna faqat mijoz xabaridan hisoblanadi.
    expect(messages[0]).toMatchObject({
      chat_id: client,
      last_incoming_at: new Date(1_780_000_100_000),
    });
  });

  it("telefondan yangi odamga birinchi xabar suhbat ochadi", async () => {
    const { owner, message } = await connectAccount();
    await post({ update_id: unique(), business_message: message({ from: { id: owner } }) });
    await idle();
    expect(await messagesOf(owner)).toMatchObject([{ origin: 'phone', last_incoming_at: null }]);
  });

  it('takroriy yangilanish va takroriy message_id bir marta yoziladi', async () => {
    const { owner, message } = await connectAccount();
    const business_message = message();
    const update = { update_id: unique(), business_message };
    expect(await Promise.all([post(update), post(update), post(update)])).toEqual([200, 200, 200]);
    await post({ update_id: unique(), business_message });
    await idle();
    expect(await messagesOf(owner)).toHaveLength(1);
  });

  it('bir suhbat xabarlari kelgan tartibda yoziladi', async () => {
    const { owner, message } = await connectAccount();
    const texts = Array.from({ length: 15 }, (_, index) => `xabar ${index}`);
    for (const text of texts) {
      await post({ update_id: unique(), business_message: message({ text }) });
    }
    await idle();
    expect((await messagesOf(owner)).map((m) => m.text)).toEqual(texts);
  });

  it("bitta mijoz ikki lichkaga yozsa, ikki alohida suhbat bo'ladi", async () => {
    const first = await connectAccount();
    const second = await connectAccount();
    const chat = { id: first.client, type: 'private' };
    await post({ update_id: unique(), business_message: first.message({ chat }) });
    await post({ update_id: unique(), business_message: second.message({ chat }) });
    await idle();
    expect(await messagesOf(first.owner)).toHaveLength(1);
    expect(await messagesOf(second.owner)).toHaveLength(1);
  });

  it("tahrir mazmunni yangilaydi, eskirgan tahrir uni qaytarmaydi", async () => {
    const { owner, message } = await connectAccount();
    const original = message({ text: 'eski' });
    const edit = (text: string, edit_date: number) =>
      post({ update_id: unique(), edited_business_message: { ...original, text, edit_date } });
    await post({ update_id: unique(), business_message: original });
    await edit('yangi', 1_780_000_300);
    await edit('kechikkan', 1_780_000_200);
    await idle();
    expect(await messagesOf(owner)).toMatchObject([
      { text: 'yangi', edited_at: new Date(1_780_000_300_000) },
    ]);
  });

  it("o'chirilgan xabar bazada belgilanadi, matni qoladi, boshqa lichkaga tegmaydi", async () => {
    const first = await connectAccount();
    const second = await connectAccount();
    const chat = { id: first.client, type: 'private' };
    const message_id = unique();
    await post({ update_id: unique(), business_message: first.message({ chat, message_id }) });
    await post({ update_id: unique(), business_message: second.message({ chat, message_id }) });
    await post({
      update_id: unique(),
      deleted_business_messages: {
        business_connection_id: first.connectionId,
        chat,
        message_ids: [message_id, 999_999],
      },
    });
    await idle();
    const [deleted] = await messagesOf(first.owner);
    expect(deleted).toMatchObject({ text: 'Salom', deleted_at: expect.any(Date) });
    expect((await messagesOf(second.owner))[0]?.deleted_at).toBeNull();
  });

  it("bazada xabar matni ochiq holda yo'q", async () => {
    const { message } = await connectAccount();
    await post({ update_id: unique(), business_message: message({ text: 'MAXFIY-MATN' }) });
    await idle();
    const { rows } = await sql<{ found: boolean }>`
      SELECT EXISTS (SELECT FROM messages WHERE position('MAXFIY-MATN'::bytea IN content_enc) > 0)
          OR EXISTS (SELECT FROM inbound_events WHERE position('MAXFIY-MATN'::bytea IN payload_enc) > 0)
          OR EXISTS (SELECT FROM pgboss.job WHERE data::text LIKE '%MAXFIY-MATN%') AS found
    `.execute(db);
    expect(rows[0]?.found).toBe(false);
  });
});

describe('buzuq ish', () => {
  /** @param retryCount navbatdagi keyingi urinishdan oldingi hisoblagich */
  async function poison(retryCount: number) {
    const { owner, client, message } = await connectAccount();
    // Manzili to'g'ri, mazmuni buzuq: webhook qabul qiladi, worker tahlil qila olmaydi.
    const broken = { ...message(), message_id: 'buzuq' };
    const update_id = unique();
    expect(await post({ update_id, business_message: broken })).toBe(200);
    await post({ update_id: unique(), business_message: message({ text: 'keyingisi' }) });
    const event = await db
      .selectFrom('inbound_events')
      .select('id')
      .where('external_id', '=', String(update_id))
      .executeTakeFirstOrThrow();
    const inRetry = sql`state = 'retry' AND (data->>'eventId')::bigint = ${event.id}`;
    await vi.waitFor(async () => {
      const { rows } = await sql`SELECT 1 FROM pgboss.job WHERE ${inRetry}`.execute(db);
      expect(rows).toHaveLength(1);
    }, 5_000);
    // Qayta urinish kutilayotganda shu suhbat to'xtab turadi, tartib buzilmaydi.
    expect(await messagesOf(owner)).toEqual([]);
    await sql`UPDATE pgboss.job SET retry_count = ${retryCount}, start_after = now() WHERE ${inRetry}`.execute(db);
    await vi.waitFor(async () => {
      expect((await messagesOf(owner)).map((m) => m.text)).toEqual(['keyingisi']);
    }, 10_000);
    const letter = await db
      .selectFrom('dead_letters')
      .select(['reason', 'attempts', 'queue'])
      .where('inbound_event_id', '=', event.id)
      .executeTakeFirstOrThrow();
    // Keyingi testlardagi idle() shu hodisani kutib qolmasin.
    await db.updateTable('inbound_events').set({ processed_at: new Date() }).where('id', '=', event.id).execute();
    return { ...letter, client };
  }

  it("oxirgi urinishdan keyin dead_letters ga o'tadi, suhbat davom etadi", async () => {
    const letter = await poison(8);
    expect(letter).toMatchObject({ queue: 'telegram-events', attempts: 10 });
    expect(letter.reason).toContain('message_id');
  });

  it("jarayon oxirgi urinishda o'chib qolgan bo'lsa ham suhbat to'silib qolmaydi", async () => {
    expect((await poison(9)).reason).toContain("to'xtagan");
  });
});
