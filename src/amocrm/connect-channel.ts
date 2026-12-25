import { type Kysely, sql } from 'kysely';
import type { Database } from '../database/schema.js';
import type { AmoChatApi } from './chat-api.js';
import type { AmoAccount, AmoRestApi } from './rest-api.js';

/** Kanalni amoCRM akkauntiga ulaydi va xabar yuborish uchun kerakli scope_id ni saqlaydi. */
export async function connectChannel(
  db: Kysely<Database>,
  subdomain: string,
  rest: Pick<AmoRestApi, 'getAccount'>,
  chat: Pick<AmoChatApi, 'connect'>,
): Promise<AmoAccount> {
  const account = await rest.getAccount();
  const connected = {
    name: account.name,
    amojo_id: account.amojo_id,
    amo_scope_id: await chat.connect(account.amojo_id),
  };
  await db
    .insertInto('tenants')
    .values({ amo_subdomain: subdomain, ...connected })
    .onConflict((oc) =>
      oc.column('amo_subdomain').doUpdateSet({ ...connected, updated_at: sql`now()` }),
    )
    .execute();
  return account;
}
