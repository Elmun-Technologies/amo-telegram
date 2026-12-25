import { type Kysely, sql } from 'kysely';
import type { Database } from '../database/schema.js';
import { AMO_EVENTS, type QueueJobs, type QueueName, type QueueService } from './queue.service.js';

export async function listDeadLetters(db: Kysely<Database>) {
  return db
    .selectFrom('dead_letters')
    .select(['id', 'queue', 'reason', 'attempts', 'created_at'])
    .where('requeued_at', 'is', null)
    .orderBy('id')
    .execute();
}

export interface RetryResult {
  requeued: number[];
  skipped: Array<{ id: number; why: string }>;
}

/**
 * Ishni o'z suhbati navbatiga qaytaradi. Menejer javobi qaytarilmaydi: unga xato ko'rsatilgan va
 * xabarni qayta yozgan bo'lishi mumkin, mijoz ikki marta olib qoladi.
 *
 * @param id berilmasa, hammasi
 */
export async function retryDeadLetters(
  db: Kysely<Database>,
  queue: QueueService,
  id?: number,
): Promise<RetryResult> {
  const letters = await db
    .selectFrom('dead_letters as d')
    .leftJoin('inbound_events as e', 'e.id', 'd.inbound_event_id')
    .select(['d.id', 'd.queue', 'd.job', 'd.job_key', 'e.payload_enc'])
    .where('d.requeued_at', 'is', null)
    .$if(id !== undefined, (query) => query.where('d.id', '=', id!))
    .orderBy('d.id')
    .execute();

  const result: RetryResult = { requeued: [], skipped: [] };
  for (const letter of letters) {
    const { job, job_key } = letter;
    if (letter.queue === AMO_EVENTS) {
      result.skipped.push({ id: letter.id, why: "menejer javobi, amoCRM'dan qayta yozilsin" });
      continue;
    }
    if (!job || !job_key || !letter.payload_enc) {
      result.skipped.push({ id: letter.id, why: 'mazmuni saqlash muddati tugab o\'chirilgan' });
      continue;
    }
    await db.transaction().execute(async (trx) => {
      const taken = await trx
        .updateTable('dead_letters')
        .set({ requeued_at: sql`now()` })
        .where('id', '=', letter.id)
        .where('requeued_at', 'is', null)
        .executeTakeFirst();
      if (taken.numUpdatedRows === 0n) return;
      await queue.enqueue(trx, letter.queue as QueueName, job_key, job as QueueJobs[QueueName]);
      result.requeued.push(letter.id);
    });
  }
  return result;
}
