import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { amoError } from './amo-error.js';
import { type HistoryMessage, historySchema } from './amo-webhook.schema.js';
import { type ChatEvent, clientOf, conversationIdOf, type TelegramChat } from './chat-message.js';
import { formatDate, isHookSigned, signRequest } from './signature.js';

const REQUEST_TIMEOUT_MS = 15_000;

/** Nest'da amoCRM chat klientini (haqiqiy yoki mock) inject qilish uchun token. */
export const AMO_CHAT = Symbol('AMO_CHAT');

export interface AmoChat {
  readonly botId: string;
  /** @returns xabarning amoCRM'dagi ID'si, javobda bo'lsa */
  send(scopeId: string | null, event: ChatEvent): Promise<string | undefined>;
  /** @param error menejerga ko'rinadigan sabab, yetkazilgan bo'lsa null */
  setDeliveryStatus(scopeId: string | null, messageId: string, error: string | null): Promise<void>;
  /** @returns chatning amoCRM'dagi ID'si */
  getChatId(scopeId: string | null, accountId: number, chat: TelegramChat): Promise<string>;
  /** @returns chatning oxirgi xabarlari */
  getHistory(scopeId: string | null, chatId: string): Promise<HistoryMessage[]>;
  isSigned(rawBody: Buffer, signature: string | undefined): boolean;
}

export interface ChannelCredentials {
  id: string;
  secret: string;
  botId: string;
}

const connectSchema = z.object({ scope_id: z.string().min(1) });
const chatSchema = z.object({ id: z.guid() });
const HISTORY_LIMIT = 50;
const sentSchema = z.object({ new_message: z.object({ msgid: z.guid() }) });

export class AmoChatApi implements AmoChat {
  readonly botId: string;

  constructor(
    private readonly channel: ChannelCredentials,
    private readonly host = 'https://amojo.amocrm.ru',
  ) {
    this.botId = channel.botId;
  }

  /** Takror chaqirish xavfsiz. Integratsiya qayta o'rnatilsa, albatta chaqiriladi. */
  async connect(amojoAccountId: string): Promise<string> {
    const body = { account_id: amojoAccountId, hook_api_version: 'v2' };
    const response = await this.request('POST', 'connect', `${this.channel.id}/connect`, body);
    return connectSchema.parse(await response.json()).scope_id;
  }

  async send(scopeId: string | null, event: ChatEvent): Promise<string | undefined> {
    const response = await this.request('POST', event.event_type, connected(scopeId), event);
    // 200 = qabul qilindi. ID o'qilmasa ham xato berilmaydi, aks holda xabar qayta yuboriladi.
    const parsed = sentSchema.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data.new_message.msgid : undefined;
  }

  async setDeliveryStatus(
    scopeId: string | null,
    messageId: string,
    error: string | null,
  ): Promise<void> {
    // 905 = "boshqa sabab", matni menejerga ko'rinadi. 1 = yetkazildi.
    const status = error ? { status_code: -1, error_code: 905, error } : { status_code: 1 };
    const target = `${connected(scopeId)}/${messageId}/delivery_status`;
    await this.request('POST', 'delivery_status', target, status);
  }

  /** Chat allaqachon bor bo'lsa, amoCRM uning ID'sini qaytaradi. */
  async getChatId(scopeId: string | null, accountId: number, chat: TelegramChat): Promise<string> {
    const response = await this.request('POST', 'chats', `${connected(scopeId)}/chats`, {
      conversation_id: conversationIdOf(accountId, chat.id),
      user: clientOf(chat),
    });
    return chatSchema.parse(await response.json()).id;
  }

  async getHistory(scopeId: string | null, chatId: string): Promise<HistoryMessage[]> {
    const target = `${connected(scopeId)}/chats/${chatId}/history?limit=${HISTORY_LIMIT}`;
    const response = await this.request('GET', 'history', target);
    if (response.status === 204) return [];
    return historySchema.parse(await response.json()).messages;
  }

  isSigned(rawBody: Buffer, signature: string | undefined): boolean {
    return isHookSigned(this.channel.secret, rawBody, signature);
  }

  private async request(
    method: 'GET' | 'POST',
    operation: string,
    target: string,
    payload?: object,
  ): Promise<Response> {
    const path = `/v2/origin/custom/${target}`;
    const body = payload ? JSON.stringify(payload) : '';
    const response = await fetch(this.host + path, {
      method,
      headers: signRequest(this.channel.secret, {
        method,
        path,
        body,
        date: formatDate(new Date()),
      }),
      ...(payload ? { body } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw await amoError(operation, response);
    return response;
  }
}

function connected(scopeId: string | null): string {
  if (!scopeId) throw new Error('Kanal akkauntga ulanmagan: `amo connect` ni bajaring');
  return scopeId;
}

/** AMO_MODE=mock: kanal tayyor bo'lguncha butun oqim yuradi, tashqariga hech narsa ketmaydi. */
export class MockAmoChat implements AmoChat {
  readonly botId = '00000000-0000-4000-8000-000000000000';

  async send(): Promise<string> {
    return randomUUID();
  }

  async setDeliveryStatus(): Promise<void> {}

  async getChatId(): Promise<string> {
    return randomUUID();
  }

  async getHistory(): Promise<HistoryMessage[]> {
    return [];
  }

  /** Kanal siri yo'q: hech bir hook haqiqiy emas. */
  isSigned(): boolean {
    return false;
  }
}
