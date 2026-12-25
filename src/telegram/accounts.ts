import { type Kysely, sql } from 'kysely';
import type { Database } from '../database/schema.js';

export interface AllowAccountInput {
  subdomain: string;
  telegramUserId: number;
  label: string;
}

/** Lichkani ruxsat ro'yxatiga qo'shadi. Bloklangan bo'lsa, qayta ochadi. */
export async function allowAccount(db: Kysely<Database>, input: AllowAccountInput): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const tenant = await trx
      .insertInto('tenants')
      .values({
        name: input.subdomain,
        amo_subdomain: input.subdomain,
        amojo_id: null,
        amo_scope_id: null,
      })
      .onConflict((oc) => oc.column('amo_subdomain').doUpdateSet({ updated_at: sql`now()` }))
      .returning('id')
      .executeTakeFirstOrThrow();
    const account = await trx
      .insertInto('telegram_accounts')
      .values({
        tenant_id: tenant.id,
        telegram_user_id: input.telegramUserId,
        label: input.label,
        amo_user_id: null,
        amojo_user_id: null,
        amo_source_id: null,
      })
      .onConflict((oc) =>
        oc
          .column('telegram_user_id')
          .doUpdateSet({ label: input.label, is_allowed: true, updated_at: sql`now()` }),
      )
      .returning('tenant_id')
      .executeTakeFirstOrThrow();
    if (account.tenant_id !== tenant.id) {
      throw new Error('Bu lichka boshqa amoCRM akkauntiga biriktirilgan');
    }
  });
}

/** @returns lichka ro'yxatda bor edimi */
export async function blockAccount(db: Kysely<Database>, telegramUserId: number): Promise<boolean> {
  const result = await db
    .updateTable('telegram_accounts')
    .set({ is_allowed: false, updated_at: sql`now()` })
    .where('telegram_user_id', '=', telegramUserId)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

export async function listAccounts(db: Kysely<Database>) {
  return db
    .selectFrom('telegram_accounts as a')
    .innerJoin('tenants as t', 't.id', 'a.tenant_id')
    .leftJoin('business_connections as c', (join) =>
      join.onRef('c.telegram_account_id', '=', 'a.id').on('c.is_enabled', '=', true),
    )
    .select(['a.telegram_user_id', 'a.label', 't.amo_subdomain', 'a.is_allowed'])
    .select(['a.amo_user_id', 'a.amo_source_id'])
    .select((eb) => [
      eb('c.id', 'is not', null).as('connected'),
      eb.fn.coalesce('c.can_reply', eb.val(false)).as('can_reply'),
    ])
    .orderBy('a.id')
    .execute();
}
