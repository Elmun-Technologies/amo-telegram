import { z } from 'zod';
import { type BusinessConnection, businessConnectionSchema } from './telegram.schema.js';

const REQUEST_TIMEOUT_MS = 10_000;
/** Faylni yuborish yoki amoCRM'ga uzatib tugatish uchun. */
const FILE_TIMEOUT_MS = 60_000;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export const webhookUrl = (baseUrl: string): string => `${baseUrl}/webhooks/telegram`;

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
const fileSchema = z.object({ file_path: z.string() });

export interface OutgoingFile {
  /** amoCRM'dagi turi: picture, video, voice, audio, qolgani fayl bo'lib ketadi. */
  type: string;
  name: string;
  data: Blob;
  caption: string;
}

const FILE_METHODS: Record<string, readonly [method: string, field: string]> = {
  picture: ['sendPhoto', 'photo'],
  video: ['sendVideo', 'video'],
  voice: ['sendVoice', 'voice'],
  audio: ['sendAudio', 'audio'],
};
const DOCUMENT = ['sendDocument', 'document'] as const;

/** Rasm sifatida qabul qilinmadi (o'lchami, formati): xabar ketmagan, fayl qilib yuborsa bo'ladi. */
const PHOTO_REJECTED = /PHOTO_|IMAGE_PROCESS_FAILED/;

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
  private readonly fileUrl: string;

  constructor(token: string, host = 'https://api.telegram.org') {
    this.baseUrl = `${host}/bot${token}`;
    this.fileUrl = `${host}/file/bot${token}`;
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

  /** Botning o'z nomidan (ogohlantirish chati uchun). */
  async sendMessage(chatId: number, text: string): Promise<void> {
    await this.call('sendMessage', { chat_id: chatId, text });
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

  /** Faylni lichka egasi nomidan yuboradi. @returns yuborilgan xabar ID'si */
  async sendBusinessFile(connectionId: string, chatId: number, file: OutgoingFile): Promise<number> {
    const send = async ([method, field]: readonly [string, string]): Promise<number> => {
      const form = new FormData();
      form.set('business_connection_id', connectionId);
      form.set('chat_id', String(chatId));
      if (file.caption) form.set('caption', file.caption);
      form.set(field, file.data, file.name);
      return sentMessageSchema.parse(await this.call(method, form)).message_id;
    };
    if (file.type !== 'picture') return send(FILE_METHODS[file.type] ?? DOCUMENT);
    if (file.data.size > MAX_PHOTO_BYTES) return send(DOCUMENT);
    try {
      return await send(FILE_METHODS['picture']!);
    } catch (error) {
      const asDocument =
        error instanceof TelegramApiError &&
        error.code === 400 &&
        PHOTO_REJECTED.test(error.description);
      if (!asDocument) throw error;
      return send(DOCUMENT);
    }
  }

  /** @returns fayl oqimi. Fayl manzilida token bor, u tashqariga chiqmaydi */
  async openFile(fileId: string): Promise<Response> {
    const { file_path } = fileSchema.parse(await this.call('getFile', { file_id: fileId }));
    const response = await fetch(`${this.fileUrl}/${file_path}`, {
      signal: AbortSignal.timeout(FILE_TIMEOUT_MS),
    });
    if (response.ok && response.body) return response;
    await response.body?.cancel();
    throw new TelegramApiError('file', response.status, 'fayl berilmadi');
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
  private async call(method: string, params: object | FormData = {}): Promise<unknown> {
    const isFile = params instanceof FormData;
    const response = await fetch(`${this.baseUrl}/${method}`, {
      method: 'POST',
      ...(isFile
        ? { body: params }
        : { body: JSON.stringify(params), headers: { 'content-type': 'application/json' } }),
      signal: AbortSignal.timeout(isFile ? FILE_TIMEOUT_MS : REQUEST_TIMEOUT_MS),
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
