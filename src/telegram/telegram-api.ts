import { z } from 'zod';
import { type BusinessConnection, businessConnectionSchema } from './telegram.schema.js';

const REQUEST_TIMEOUT_MS = 10_000;

const responseSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), result: z.unknown() }),
  z.object({
    ok: z.literal(false),
    error_code: z.number(),
    description: z.string(),
    parameters: z.object({ retry_after: z.number().optional() }).optional(),
  }),
]);

const botSchema = z.object({
  username: z.string().optional(),
  can_connect_to_business: z.boolean().optional(),
});

const sentMessageSchema = z.object({ message_id: z.number() });

const webhookInfoSchema = z.object({
  url: z.string(),
  pending_update_count: z.number(),
  last_error_date: z.number().optional(),
  last_error_message: z.string().optional(),
  allowed_updates: z.array(z.string()).optional(),
});

export class TelegramApiError extends Error {
  override readonly name = 'TelegramApiError';

  constructor(
    method: string,
    readonly code: number,
    readonly description: string,
    readonly retryAfter?: number,
  ) {
    super(`${method}: ${code} ${description}`);
  }
}

export class TelegramApi {
  private readonly baseUrl: string;

  constructor(token: string, host = 'https://api.telegram.org') {
    this.baseUrl = `${host}/bot${token}`;
  }

  async getMe(): Promise<z.infer<typeof botSchema>> {
    return botSchema.parse(await this.call('getMe'));
  }

  async getBusinessConnection(connectionId: string): Promise<BusinessConnection> {
    const result = await this.call('getBusinessConnection', {
      business_connection_id: connectionId,
    });
    return businessConnectionSchema.parse(result);
  }

  /** Lichka egasi nomidan yuboradi. @returns yuborilgan xabar ID'si */
  async sendBusinessMessage(connectionId: string, chatId: number, text: string): Promise<number> {
    const result = await this.call('sendMessage', {
      business_connection_id: connectionId,
      chat_id: chatId,
      text,
    });
    return sentMessageSchema.parse(result).message_id;
  }

  async setWebhook(params: {
    url: string;
    secret_token: string;
    allowed_updates: readonly string[];
    max_connections: number;
  }): Promise<void> {
    await this.call('setWebhook', params);
  }

  async getWebhookInfo(): Promise<z.infer<typeof webhookInfoSchema>> {
    return webhookInfoSchema.parse(await this.call('getWebhookInfo'));
  }

  /** URL ichida token bor: xato matniga hech qachon qo'shilmaydi. */
  private async call(method: string, params: object = {}): Promise<unknown> {
    const response = await fetch(`${this.baseUrl}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const parsed = responseSchema.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) {
      throw new TelegramApiError(method, response.status, "javob formati noto'g'ri");
    }
    if (!parsed.data.ok) {
      const { error_code, description, parameters } = parsed.data;
      throw new TelegramApiError(method, error_code, description, parameters?.retry_after);
    }
    return parsed.data.result;
  }
}
