import { z } from 'zod';
import { amoError } from './amo-error.js';

const REQUEST_TIMEOUT_MS = 15_000;

const accountSchema = z.object({ id: z.number(), name: z.string(), amojo_id: z.guid() });
export type AmoAccount = z.infer<typeof accountSchema>;

/** amoCRM REST API v4, uzoq muddatli token bilan. */
export class AmoRestApi {
  private readonly host: string;

  constructor(
    subdomain: string,
    private readonly token: string,
    host?: string,
  ) {
    this.host = host ?? `https://${subdomain}.amocrm.ru`;
  }

  async getAccount(): Promise<AmoAccount> {
    const response = await fetch(`${this.host}/api/v4/account?with=amojo_id`, {
      headers: { authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw await amoError('account', response);
    return accountSchema.parse(await response.json());
  }
}
