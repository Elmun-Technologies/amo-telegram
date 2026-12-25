import { type Kysely, sql } from 'kysely';
import type { Database } from '../database/schema.js';
import { sourceIdOf } from './chat-message.js';
import type { AmoRestApi, AmoUser } from './rest-api.js';

export interface BindAccountInput {
  subdomain: string;
  telegramUserId: number;
  amoUserId: number;
  /** Kanal kodi: manba shu kanalga tegishli ekanini bildiradi. */
  channelCode: string;
}

/** Lichkaga amoCRM'da alohida manba ochadi va javobgar menejerni bog'laydi. Takrorlash xavfsiz. */
export async function bindAccount(
  db: Kysely<Database>,
  rest: Pick<AmoRestApi, 'getUsers' | 'saveSource'>,
  { subdomain, telegramUserId, amoUserId, channelCode }: BindAccountInput,
): Promise<{ label: string; manager: AmoUser }> {
  const account = await db
    .selectFrom('telegram_accounts as a')
    .innerJoin('tenants as t', 't.id', 'a.tenant_id')
    .select(['a.id', 'a.label'])
    .where('t.amo_subdomain', '=', subdomain)
    .where('a.telegram_user_id', '=', telegramUserId)
    .executeTakeFirst();
  if (!account) throw new Error(`Lichka ro'yxatda yo'q: ${telegramUserId}. Avval \`account allow\``);

  const manager = (await rest.getUsers()).find((user) => user.id === amoUserId);
  if (!manager) throw new Error(`amoCRM'da bunday foydalanuvchi yo'q: ${amoUserId}`);
  if (!manager.amojo_id) {
    throw new Error(`${manager.name}: chatlar servisida ID yo'q. U amoCRM'ga bir marta kirsin`);
  }

  const sourceId = await rest.saveSource({
    externalId: sourceIdOf(account.id),
    name: account.label,
    originCode: channelCode,
  });
  await db
    .updateTable('telegram_accounts')
    .set({
      amo_user_id: manager.id,
      amojo_user_id: manager.amojo_id,
      amo_source_id: sourceId,
      updated_at: sql`now()`,
    })
    .where('id', '=', account.id)
    .execute();
  return { label: account.label, manager };
}
