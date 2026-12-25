import { type Kysely, sql } from 'kysely';
import { replySchema } from '../amocrm/amo-webhook.schema.js';
import { parseConversationId } from '../amocrm/chat-message.js';
import type { Encryption } from '../crypto/encryption.js';
import type { Database } from '../database/schema.js';
import { envelopeSchema } from '../telegram/telegram.schema.js';

const BATCH = 500;

export interface FoundClient {
  telegramId: number;
  name: string;
}

/** Mijozning Telegram ID'sini ismi yoki username'i bo'yicha topadi (saqlash muddati ichida). */
export async function findClients(
  db: Kysely<Database>,
  encryption: Encryption,
  query: string,
): Promise<FoundClient[]> {
  const needle = query.replace(/^@/, '').toLowerCase();
  const found = new Map<number, string>();
  for await (const { source, payload } of payloads(db, encryption)) {
    const chat = source === 'telegram' ? telegramChat(payload) : undefined;
    if (!chat) continue;
    const { first_name, last_name, username } = chat;
    const name = [first_name, last_name, username && `@${username}`].filter(Boolean).join(' ');
    if (name.toLowerCase().includes(needle)) found.set(chat.id, name);
  }
  return [...found].map(([telegramId, name]) => ({ telegramId, name }));
}

/**
 * Bitta mijozning hamma lichkalardagi yozishmasini o'chiradi. Webhook yozuvining faqat mazmuni
 * tozalanadi: ID'si takroriy webhook'dan himoya uchun kerak.
 */
export async function deleteClient(
  db: Kysely<Database>,
  encryption: Encryption,
  telegramId: number,
): Promise<{ conversations: number; events: number }> {
  const conversations = await db
    .selectFrom('conversations')
    .select(['id', 'tenant_id', 'telegram_account_id', 'amo_chat_id'])
    .where('chat_id', '=', telegramId)
    .execute();
  const ids = conversations.map(({ id }) => id);
  const amoChats = new Set(conversations.map(({ amo_chat_id }) => amo_chat_id));

  const eventIds: number[] = [];
  for await (const { id, source, payload } of payloads(db, encryption)) {
    const isTheirs =
      source === 'telegram'
        ? telegramChat(payload)?.id === telegramId
        : isReplyTo(payload, telegramId, amoChats);
    if (isTheirs) eventIds.push(id);
  }

  const accounts = await db.selectFrom('telegram_accounts').select('id').execute();
  const keys = [
    ...accounts.map(({ id }) => `${id}:${telegramId}`),
    ...conversations.map(({ tenant_id, amo_chat_id }) => `${tenant_id}:${amo_chat_id}`),
  ];
  await db.transaction().execute(async (trx) => {
    // Kutayotgan ish o'chirilgan suhbatni qidirib, xato bermasin.
    await sql`
      DELETE FROM pgboss.job
      WHERE singleton_key = ANY(${keys})
         OR (data->>'conversationId')::bigint = ANY(${ids}::bigint[])
    `.execute(trx);
    await sql`
      DELETE FROM dead_letters
      WHERE job_key = ANY(${keys})
         OR inbound_event_id = ANY(${eventIds}::bigint[])
         OR (job->>'conversationId')::bigint = ANY(${ids}::bigint[])
    `.execute(trx);
    await sql`
      UPDATE inbound_events SET payload_enc = NULL WHERE id = ANY(${eventIds}::bigint[])
    `.execute(trx);
    await sql`DELETE FROM messages WHERE conversation_id = ANY(${ids}::bigint[])`.execute(trx);
    await sql`DELETE FROM conversations WHERE id = ANY(${ids}::bigint[])`.execute(trx);
  });
  return { conversations: ids.length, events: eventIds.length };
}

/** Mazmun shifrlangan, shuning uchun qidiruv faqat hammasini ochib ko'rish bilan bo'ladi. */
async function* payloads(db: Kysely<Database>, encryption: Encryption) {
  let after = 0;
  for (;;) {
    const events = await db
      .selectFrom('inbound_events')
      .select(['id', 'source', 'payload_enc'])
      .where('id', '>', after)
      .where('payload_enc', 'is not', null)
      .orderBy('id')
      .limit(BATCH)
      .execute();
    if (events.length === 0) return;
    for (const { id, source, payload_enc } of events) {
      yield { id, source, payload: encryption.decryptJson(payload_enc!) };
      after = id;
    }
  }
}

function telegramChat(payload: unknown) {
  const update = envelopeSchema.safeParse(payload).data;
  const target =
    update?.business_message ?? update?.edited_business_message ?? update?.deleted_business_messages;
  return target?.chat;
}

function isReplyTo(
  payload: unknown,
  telegramId: number,
  amoChats: ReadonlySet<string | null>,
): boolean {
  const conversation = replySchema.safeParse(payload).data?.conversation;
  if (!conversation) return false;
  const ours = parseConversationId(conversation.client_id);
  return ours ? ours.chatId === telegramId : amoChats.has(conversation.id);
}
