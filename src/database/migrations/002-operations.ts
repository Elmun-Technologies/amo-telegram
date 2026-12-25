import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  // Qayta yuborish uchun ishning o'zi va suhbat navbati kaliti kerak. Ichida faqat ID'lar bor.
  await sql`ALTER TABLE dead_letters ADD COLUMN job jsonb, ADD COLUMN job_key text`.execute(db);
  // Backup tiklangan vaqt: undan oldingi amoCRM javoblari yo'qolgan deb hisoblanmaydi.
  await sql`ALTER TABLE tenants ADD COLUMN history_from timestamptz`.execute(db);
  await sql`CREATE INDEX ON messages (updated_at) WHERE content_enc IS NOT NULL`.execute(db);
}
