import { z } from 'zod';
import { amoError } from './amo-error.js';

const REQUEST_TIMEOUT_MS = 15_000;
const PAGE_LIMIT = 250;

/** Nest'da REST klientini inject qilish uchun token. AMO_MODE=mock da `null`. */
export const AMO_REST = Symbol('AMO_REST');

const accountSchema = z.object({ id: z.number(), name: z.string(), amojo_id: z.guid() });
export type AmoAccount = z.infer<typeof accountSchema>;

const userSchema = z.object({ id: z.number(), name: z.string(), amojo_id: z.guid().nullish() });
const usersSchema = z.object({ _embedded: z.object({ users: z.array(userSchema) }) });
export type AmoUser = z.infer<typeof userSchema>;

const sourcesSchema = z.object({
  _embedded: z.object({ sources: z.array(z.object({ id: z.number(), external_id: z.unknown() })) }),
});

/** Bizniki bo'lmagan so'rov kutilmagan ko'rinishda bo'lsa ham qolganlari o'qiladi. */
const chatRequestsSchema = z.object({
  _embedded: z.object({
    unsorted: z.array(
      z.object({
        uid: z.string(),
        metadata: z
          .object({ origin: z.object({ chat_id: z.string() }) })
          .optional()
          .catch(undefined),
      }),
    ),
  }),
});

/** amoCRM REST API v4, uzoq muddatli token bilan. */
export class AmoRestApi {
  private readonly host: string;

  constructor(
    readonly subdomain: string,
    private readonly token: string,
    host?: string,
  ) {
    this.host = host ?? `https://${subdomain}.amocrm.ru`;
  }

  async getAccount(): Promise<AmoAccount> {
    return accountSchema.parse(await this.request('GET', 'account?with=amojo_id'));
  }

  async getUsers(): Promise<AmoUser[]> {
    const result = await this.request('GET', `users?with=amojo_id&limit=${PAGE_LIMIT}`);
    return usersSchema.parse(result)._embedded.users;
  }

  /** Manbani yaratadi, bor bo'lsa nomini yangilaydi. @returns manba ID'si */
  async saveSource({
    externalId,
    name,
    originCode,
  }: {
    externalId: string;
    name: string;
    originCode: string;
  }): Promise<number> {
    const found = await this.request('GET', `sources?${query({ 'filter[external_id]': externalId })}`);
    const sources = found ? sourcesSchema.parse(found)._embedded.sources : [];
    const existing = sources.find((source) => source.external_id === externalId);
    if (existing) {
      await this.request('PATCH', `sources/${existing.id}`, { name });
      return existing.id;
    }
    const created = await this.request('POST', 'sources', [
      { name, external_id: externalId, origin_code: originCode },
    ]);
    return sourcesSchema.parse(created)._embedded.sources[0]!.id;
  }

  /** «Неразобранное» dagi chat so'rovlari, yangisidan eskisiga. */
  async getChatRequests(): Promise<Array<{ uid: string; chatId: string | undefined }>> {
    const params = query({
      'filter[category][]': 'chats',
      'order[created_at]': 'desc',
      limit: String(PAGE_LIMIT),
    });
    const result = await this.request('GET', `leads/unsorted?${params}`);
    if (!result) return [];
    return chatRequestsSchema
      .parse(result)
      ._embedded.unsorted.map(({ uid, metadata }) => ({ uid, chatId: metadata?.origin.chat_id }));
  }

  async acceptRequest(uid: string, userId: number): Promise<void> {
    await this.request('POST', `leads/unsorted/${encodeURIComponent(uid)}/accept`, {
      user_id: userId,
    });
  }

  /** @returns javob body'si, 204 bo'lsa undefined */
  private async request(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: object,
  ): Promise<unknown> {
    const response = await fetch(`${this.host}/api/v4/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw await amoError(path.split('?', 1)[0]!, response);
    return response.status === 204 ? undefined : response.json();
  }
}

const query = (params: Record<string, string>): string => new URLSearchParams(params).toString();
