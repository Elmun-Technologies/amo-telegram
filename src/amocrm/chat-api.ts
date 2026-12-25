import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { amoError } from './amo-error.js';
import type { ChatEvent } from './chat-message.js';
import { formatDate, signRequest } from './signature.js';

const REQUEST_TIMEOUT_MS = 15_000;

/** Nest'da amoCRM chat klientini (haqiqiy yoki mock) inject qilish uchun token. */
export const AMO_CHAT = Symbol('AMO_CHAT');

export interface AmoChat {
  readonly botId: string;
  /** @returns xabarning amoCRM'dagi ID'si, javobda bo'lsa */
  send(scopeId: string | null, event: ChatEvent): Promise<string | undefined>;
}

export interface ChannelCredentials {
  id: string;
  secret: string;
  botId: string;
}

const connectSchema = z.object({ scope_id: z.string().min(1) });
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
    const response = await this.post('connect', `${this.channel.id}/connect`, body);
    return connectSchema.parse(await response.json()).scope_id;
  }

  async send(scopeId: string | null, event: ChatEvent): Promise<string | undefined> {
    if (!scopeId) throw new Error('Kanal akkauntga ulanmagan: `amo connect` ni bajaring');
    const response = await this.post(event.event_type, scopeId, event);
    // 200 = qabul qilindi. ID o'qilmasa ham xato berilmaydi, aks holda xabar qayta yuboriladi.
    const parsed = sentSchema.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data.new_message.msgid : undefined;
  }

  private async post(operation: string, target: string, payload: object): Promise<Response> {
    const path = `/v2/origin/custom/${target}`;
    const body = JSON.stringify(payload);
    const response = await fetch(this.host + path, {
      method: 'POST',
      headers: signRequest(this.channel.secret, {
        method: 'POST',
        path,
        body,
        date: formatDate(new Date()),
      }),
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw await amoError(operation, response);
    return response;
  }
}

/** AMO_MODE=mock: kanal tayyor bo'lguncha butun oqim yuradi, tashqariga hech narsa ketmaydi. */
export class MockAmoChat implements AmoChat {
  readonly botId = '00000000-0000-4000-8000-000000000000';

  async send(): Promise<string> {
    return randomUUID();
  }
}
