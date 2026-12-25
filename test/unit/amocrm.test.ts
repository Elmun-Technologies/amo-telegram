import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { amoError } from '../../src/amocrm/amo-error.js';
import {
  editMessage,
  messageBody,
  newMessage,
  type OutgoingChatMessage,
} from '../../src/amocrm/chat-message.js';
import { formatDate, signRequest } from '../../src/amocrm/signature.js';
import { PermanentError } from '../../src/queue/permanent-error.js';

interface Sample {
  method: string;
  path: string;
  date: string;
  body: string;
  md5: string;
  signature: string;
}
const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/amocrm-signatures.json', import.meta.url), 'utf8'),
) as { secret: string; requests: Sample[] };

describe('imzo', () => {
  it('hujjatdagi 7 ta namuna bor', () => {
    expect(fixture.requests).toHaveLength(7);
  });

  it.each(fixture.requests)('hujjatdagi namunaga mos: $method $path', (sample) => {
    expect(signRequest(fixture.secret, sample)).toMatchObject({
      'Content-MD5': sample.md5,
      'X-Signature': sample.signature,
    });
  });

  it('GET parametrlari imzoga kirmaydi, body va sana kiradi', () => {
    const request = { method: 'GET', path: '/v2/x', body: '', date: 'D' };
    const sign = (change: object) => signRequest('s', { ...request, ...change })['X-Signature'];
    expect(sign({ path: '/v2/x?limit=1' })).toBe(sign({}));
    expect(sign({ body: '{}' })).not.toBe(sign({}));
    expect(sign({ date: 'E' })).not.toBe(sign({}));
  });

  it('sana RFC 2822 formatida', () => {
    expect(formatDate(new Date('2021-12-15T23:12:55Z'))).toBe('Wed, 15 Dec 2021 23:12:55 +0000');
  });
});

describe('xabar', () => {
  const MANAGER = '76fc2bea-902f-425c-9a3d-dcdac4766090';
  const BOT = 'f1910c7f-b1e0-4184-bd09-c7def2a9109a';
  const message = (fields: Partial<OutgoingChatMessage> = {}): OutgoingChatMessage => ({
    account: { id: 3, label: 'Sotuv 1', managerAmojoId: MANAGER, hasSource: false },
    chat: { id: 200, first_name: 'Ali', last_name: 'Valiyev', username: 'ali' },
    messageId: 1042,
    sentAt: new Date(1_780_000_000_000),
    content: { type: 'text', text: 'Salom' },
    mediaUrl: 'https://crm.example.com/media/x',
    author: 'client',
    botId: BOT,
    silent: false,
    ...fields,
  });
  const client = { id: 'tg-u-200', name: 'Ali Valiyev', profile_link: 'https://t.me/ali' };

  it("mijozdan: sender = mijoz, receiver yo'q", () => {
    expect(newMessage(message())).toEqual({
      event_type: 'new_message',
      payload: {
        timestamp: 1_780_000_000,
        msec_timestamp: 1_780_000_000_042,
        msgid: 'tg-3-200-1042',
        conversation_id: 'tg-3-200',
        message: { type: 'text', text: 'Salom' },
        silent: false,
        sender: client,
      },
    });
  });

  it('telefondan: menejer nomidan mijozga', () => {
    expect(newMessage(message({ author: 'manager' })).payload).toMatchObject({
      sender: { id: 'tg-m-3', name: 'Sotuv 1', ref_id: MANAGER },
      receiver: client,
    });
  });

  it.each([
    ['menejer biriktirilmagan', { author: 'manager', account: { id: 3, label: 'Sotuv 1', managerAmojoId: null, hasSource: false } }],
    ['avto-javob', { author: 'bot' }],
  ] as const)('%s: kanal boti nomidan', (_name, fields) => {
    expect(newMessage(message(fields)).payload.sender).toEqual({
      id: 'tg-b-3',
      name: 'Sotuv 1',
      ref_id: BOT,
    });
  });

  it("ism bo'lmasa ham amoCRM talab qiladigan nom bor", () => {
    expect(newMessage(message({ chat: { id: 5 } })).payload.sender?.name).toBe('Telegram 5');
    expect(newMessage(message({ chat: { id: 5, username: 'u' } })).payload.sender?.name).toBe('u');
  });

  it('tahrir: xuddi shu msgid, ishtirokchilarsiz', () => {
    const { event_type, payload } = editMessage(message());
    expect(event_type).toBe('edit_message');
    expect(payload.msgid).toBe('tg-3-200-1042');
    expect(payload).not.toHaveProperty('sender');
    expect(payload).not.toHaveProperty('silent');
  });

  it('manba faqat amoCRM\'da ochilgan bo\'lsa yuboriladi', () => {
    const account = { id: 3, label: 'Sotuv 1', managerAmojoId: null, hasSource: true };
    expect(newMessage(message({ account })).payload.source).toEqual({ external_id: 'tg-3' });
    expect(newMessage(message()).payload).not.toHaveProperty('source');
  });

  describe('fayl', () => {
    const file = { file_id: 'f', file_unique_id: 'f', file_size: 100 };
    const url = 'https://crm.example.com/media/x';
    const body = (type: string, fields: object = {}, text = '') =>
      messageBody({ type, text, file: { ...file, ...fields } }, 7, url);

    it("amoCRM turi va majburiy maydonlari bilan boradi", () => {
      expect(body('photo', {}, 'Izoh')).toEqual({
        type: 'picture',
        text: 'Izoh',
        media: url,
        file_name: 'photo-7.jpg',
        file_size: 100,
      });
      expect(body('voice', { duration: 3 })).toMatchObject({
        type: 'voice',
        file_name: 'voice-7.ogg',
        media_duration: 3,
      });
      expect(body('document', { file_name: 'narx.pdf' })).toMatchObject({
        type: 'file',
        file_name: 'narx.pdf',
      });
      const types = ['video', 'animation', 'video_note', 'audio'].map((type) => body(type).type);
      expect(types).toEqual(['video', 'video', 'video', 'audio']);
    });

    it("bot ololmaydigan fayl o'rniga matn boradi, izoh yo'qolmaydi", () => {
      const big = { file_size: 20 * 1024 * 1024 + 1, file_name: 'film.mp4' };
      expect(body('video', big, 'Izoh')).toEqual({
        type: 'text',
        text: "[video: film.mp4, Telegram'da ko'ring] Izoh",
      });
      expect(body('photo', { file_size: undefined })).toEqual({
        type: 'text',
        text: "[rasm, Telegram'da ko'ring]",
      });
      expect(body('video', { file_size: 20 * 1024 * 1024 }).type).toBe('video');
    });
  });
});

describe('amoCRM xatosi', () => {
  it("400 qayta urinilmaydi, qolganlari uriniladi", async () => {
    expect(await amoError('x', new Response('', { status: 400 }))).toBeInstanceOf(PermanentError);
    for (const status of [401, 403, 404, 429, 500, 502]) {
      expect(await amoError('x', new Response('', { status }))).not.toBeInstanceOf(PermanentError);
    }
  });

  it("faqat xato matnini oladi, javobdagi boshqa maydonlarni emas", async () => {
    const response = Response.json({ error: 'Bad msgid', text: 'MAXFIY' }, { status: 400 });
    expect((await amoError('new_message', response)).message).toBe(
      'amoCRM new_message: 400 (Bad msgid)',
    );
  });

  it("faylga imzoli havola xato matniga tushmaydi", async () => {
    const error = 'Cannot load https://crm.example.com/media/1.2.imzo now';
    const { message } = await amoError('x', Response.json({ error }, { status: 400 }));
    expect(message).toBe('amoCRM x: 400 (Cannot load https://crm.example.com/media/[yashirilgan] now)');
  });
});
