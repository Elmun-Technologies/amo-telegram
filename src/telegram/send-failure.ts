import { TelegramApiError } from './telegram-api.js';

/** Xabar mijozga nega yetmagani. `unknown` = yetgan bo'lishi ham mumkin. */
export type SendFailure =
  | 'window_closed'
  | 'not_connected'
  | 'blocked'
  | 'too_long'
  | 'caption_too_long'
  | 'file_too_large'
  | 'voice_forbidden'
  | 'rejected'
  | 'unknown';

/** Bu xatolarda so'rov Telegram'ga umuman yetib bormagan, takrorlash xavfsiz. */
const NOT_SENT = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/**
 * Bot API noma'lum MTProto xatosini o'zgartirmasdan uzatadi ("Bad Request: KOD"), qolganini matnga
 * aylantiradi (tdlib/telegram-bot-api, Client.cpp: fail_query_with_error).
 */
const REJECTIONS: Array<[RegExp, SendFailure]> = [
  [/BUSINESS_PEER_USAGE_MISSING/, 'window_closed'],
  [/business connection not found|BUSINESS_CONNECTION_INVALID/i, 'not_connected'],
  [/blocked by the user|USER_IS_BLOCKED/, 'blocked'],
  [/message is too long|MESSAGE_TOO_LONG/, 'too_long'],
  [/caption is too long|MEDIA_CAPTION_TOO_LONG/, 'caption_too_long'],
  [/Request Entity Too Large/i, 'file_too_large'],
  [/VOICE_MESSAGES_FORBIDDEN/, 'voice_forbidden'],
];

/** Idempotentlik kaliti yo'q: natijasi noaniq so'rov hech qachon `retry` bo'lmaydi. */
export function classifySendError(error: unknown): SendFailure | 'retry' {
  if (error instanceof TelegramApiError) {
    if (error.code === 401 || error.code === 429 || error.code >= 500) return 'retry';
    if (error.code < 400) return 'unknown';
    return REJECTIONS.find(([pattern]) => pattern.test(error.description))?.[1] ?? 'rejected';
  }
  const cause = error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
  return NOT_SENT.has(String(cause?.code)) ? 'retry' : 'unknown';
}
