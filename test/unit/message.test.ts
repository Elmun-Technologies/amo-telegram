import { describe, expect, it } from 'vitest';
import { detectSender, extractContent, isClientChat } from '../../src/telegram/message.js';
import { messageSchema } from '../../src/telegram/telegram.schema.js';

const OWNER = 100;
const CLIENT = 200;

describe('detectSender', () => {
  it('mijoz yozgan', () => {
    expect(detectSender({ from: { id: CLIENT } }, OWNER)).toBe('client');
  });

  it('lichka egasi telefondan yozgan', () => {
    expect(detectSender({ from: { id: OWNER } }, OWNER)).toBe('phone');
  });

  it("o'zimiz bot orqali yuborgan: egasi nomidan bo'lsa ham `bot`", () => {
    const message = { from: { id: OWNER }, sender_business_bot: { id: 1 } };
    expect(detectSender(message, OWNER)).toBe('bot');
  });
});

describe('isClientChat', () => {
  it.each([
    ['mijoz', { id: CLIENT, type: 'private' }, true],
    ['saqlangan xabarlar', { id: OWNER, type: 'private' }, false],
    ['Telegram xizmati (kirish kodlari)', { id: 777000, type: 'private' }, false],
    ['guruh', { id: -5, type: 'group' }, false],
  ])('%s', (_name, chat, expected) => {
    expect(isClientChat(chat, OWNER)).toBe(expected);
  });
});

describe('extractContent', () => {
  const content = (fields: object) =>
    extractContent(
      messageSchema.parse({
        message_id: 1,
        business_connection_id: 'c',
        date: 1,
        chat: { id: CLIENT, type: 'private' },
        ...fields,
      }),
    );
  const file = (id: string, extra = {}) => ({ file_id: id, file_unique_id: id, ...extra });

  it('matn', () => {
    expect(content({ text: 'Salom' })).toEqual({ type: 'text', text: 'Salom' });
  });

  it('rasmning eng kattasini oladi, izohni saqlaydi', () => {
    const photo = [file('s', { file_size: 10 }), file('l', { file_size: 99 }), file('m', { file_size: 50 })];
    expect(content({ photo, caption: 'Izoh' })).toMatchObject({
      type: 'photo',
      text: 'Izoh',
      file: { file_id: 'l' },
    });
  });

  it("jonli rasm oddiy rasm bo'lib o'tadi", () => {
    expect(content({ photo: [file('p')], live_photo: file('v') }).type).toBe('photo');
  });

  it.each(['video', 'document', 'audio', 'voice', 'video_note'])('fayl: %s', (type) => {
    expect(content({ [type]: file('f') })).toMatchObject({ type, file: { file_id: 'f' } });
  });

  it("animatsiya document emas, animation bo'lib o'tadi", () => {
    expect(content({ document: file('d'), animation: file('a') }).type).toBe('animation');
  });

  it.each([
    [{ sticker: { emoji: '😀' } }, '[stiker 😀]'],
    [{ sticker: {} }, '[stiker]'],
    [{ contact: { phone_number: '+998', first_name: 'Ali' } }, '[kontakt: Ali, +998]'],
    [{ location: { latitude: 41.3, longitude: 69.2 } }, '[lokatsiya] https://maps.google.com/?q=41.3,69.2'],
    [{ poll: { question: 'Qachon?' } }, "[so'rovnoma: Qachon?]"],
    [{ story: {} }, '[istoriya]'],
    [{ kelajakdagi_tur: {} }, "[qo'llab-quvvatlanmaydigan xabar, Telegram'da ko'ring]"],
  ])("fayl bo'lmagan tur matnga aylanadi: %j", (fields, text) => {
    expect(content(fields).text).toBe(text);
  });

  it("joy: nomi va lokatsiyasi", () => {
    const location = { latitude: 1, longitude: 2 };
    const result = content({ location, venue: { location, title: 'Ofis', address: 'Chilonzor' } });
    expect(result).toEqual({
      type: 'venue',
      text: '[joy: Ofis, Chilonzor] https://maps.google.com/?q=1,2',
    });
  });
});
