import { describe, expect, it } from 'vitest';
import { hookSchema, replyText } from '../../src/amocrm/amo-webhook.schema.js';
import { conversationIdOf, parseConversationId } from '../../src/amocrm/chat-message.js';
import { isHookSigned } from '../../src/amocrm/signature.js';
import { classifySendError } from '../../src/telegram/send-failure.js';
import { TelegramApiError } from '../../src/telegram/telegram-api.js';
import { CHANNEL, signHook } from '../helpers/amo.js';

describe('webhook imzosi', () => {
  const body = '{"text":"Salom \\u0421"}';
  const check = (raw: string, signature: string | undefined) =>
    isHookSigned(CHANNEL.secret, Buffer.from(raw), signature);

  it("faqat o'zgarmagan body va to'g'ri imzo qabul qilinadi", () => {
    expect(check(body, signHook(body))).toBe(true);
    expect(check(body, signHook(body).toUpperCase())).toBe(true);
    expect(check(`${body} `, signHook(body))).toBe(false);
    expect(check(body, undefined)).toBe(false);
    expect(check(body, '')).toBe(false);
  });
});

describe('hook', () => {
  const message = (fields: object = {}) => ({
    message: {
      conversation: { id: '8e4d4baa-9e6c-4a88-838a-5f62be227bdc', client_id: 'tg-3-200' },
      timestamp: 1_639_572_260,
      message: { id: '0371a0ff-b78a-4c7b-8538-a7d547e10692', type: 'text', text: 'Salom', ...fields },
    },
  });
  const text = (fields: object) => replyText(hookSchema.parse(message(fields)).message!);

  it("tugmalar matnga qo'shiladi", () => {
    const buttons = [[{ text: 'Ha' }, { text: 'Sayt', url: 'https://example.com' }]];
    expect(text({ markup: { mode: 'inline', buttons } })).toBe(
      'Salom\n\n• Ha\n• Sayt: https://example.com',
    );
  });

  it("notanish tugma formati matnni yo'qotmaydi", () => {
    expect(text({ markup: { list_message: {} } })).toBe('Salom');
    expect(text({ markup: [] })).toBe('Salom');
  });

  it("yozmoqda va reaksiya hook'larida xabar yo'q", () => {
    expect(hookSchema.parse({ account_id: 'x', action: { typing: {} } }).message).toBeUndefined();
  });

  it('suhbat ID\'si ikki tomonga bir xil', () => {
    expect(parseConversationId(conversationIdOf(3, 200))).toEqual({ accountId: 3, chatId: 200 });
    for (const id of [undefined, '', 'tg-3', 'tg-3-200-5', 'boshqa-3-200']) {
      expect(parseConversationId(id)).toBeUndefined();
    }
  });
});

describe('Telegram xatosi', () => {
  const api = (code: number, description = '') =>
    new TelegramApiError('sendMessage', code, description);
  const network = (code: string) => new TypeError('fetch failed', { cause: { code } });

  it.each([
    [api(400, 'Bad Request: BUSINESS_PEER_USAGE_MISSING'), 'window_closed'],
    [api(400, 'Bad Request: business connection not found'), 'not_connected'],
    [api(403, 'Forbidden: bot was blocked by the user'), 'blocked'],
    [api(400, 'Bad Request: message is too long'), 'too_long'],
    [api(400, 'Bad Request: message caption is too long'), 'caption_too_long'],
    [api(413, 'Request Entity Too Large'), 'file_too_large'],
    [api(400, 'Bad Request: VOICE_MESSAGES_FORBIDDEN'), 'voice_forbidden'],
    [api(400, 'Bad Request: BUSINESS_PEER_INVALID'), 'rejected'],
    [api(429, 'Too Many Requests: retry after 5'), 'retry'],
    [api(502, "javob formati noto'g'ri"), 'retry'],
    [api(401, 'Unauthorized'), 'retry'],
    [network('ECONNREFUSED'), 'retry'],
    [network('ENOTFOUND'), 'retry'],
  ])('%s → %s', (error, expected) => {
    expect(classifySendError(error)).toBe(expected);
  });

  it.each([
    ['timeout', new DOMException('timeout', 'TimeoutError')],
    ['javobsiz uzilish', network('UND_ERR_SOCKET')],
    ['ulanish uzildi', network('ECONNRESET')],
    ["200, lekin o'qib bo'lmaydi", api(200)],
  ])('%s: yetgan bo\'lishi mumkin, qayta yuborilmaydi', (_name, error) => {
    expect(classifySendError(error)).toBe('unknown');
  });
});
