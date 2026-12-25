import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import { type Kysely, sql, type Transaction } from 'kysely';
import { fromKysely, type JobWithMetadata, PgBoss } from 'pg-boss';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { PermanentError } from './permanent-error.js';

export const TELEGRAM_EVENTS = 'telegram-events';
export const AMO_EVENTS = 'amocrm-events';
/** Javob natijasini amoCRM'ga bildirish. */
export const AMO_STATUSES = 'amocrm-statuses';
/** Suhbatning amoCRM chat ID'sini olish. */
export const AMO_CHATS = 'amocrm-chats';

export interface BaseJob {
  tenantId: number;
  eventId: number;
}

export interface QueueJobs {
  [TELEGRAM_EVENTS]: BaseJob & { accountId: number };
  [AMO_EVENTS]: BaseJob;
  [AMO_STATUSES]: BaseJob & { error: string | null };
  [AMO_CHATS]: BaseJob & { conversationId: number };
}
export type QueueName = keyof QueueJobs;

/** Bir vaqtda nechta ish va bo'sh navbat necha soniyada tekshiriladi. */
const QUEUES: Record<QueueName, { concurrency: number; pollingSeconds: number }> = {
  [TELEGRAM_EVENTS]: { concurrency: 4, pollingSeconds: 0.5 },
  [AMO_EVENTS]: { concurrency: 4, pollingSeconds: 0.5 },
  [AMO_STATUSES]: { concurrency: 2, pollingSeconds: 1 },
  [AMO_CHATS]: { concurrency: 1, pollingSeconds: 5 },
};
const QUEUE_NAMES = Object.keys(QUEUES) as QueueName[];

export type JobHandler<Q extends QueueName> = (job: QueueJobs[Q]) => Promise<void>;
/** Urinishlar tugaganda dead_letters yozuvi bilan bitta tranzaksiyada chaqiriladi. */
export type ExhaustedHandler<Q extends QueueName> = (
  trx: Transaction<Database>,
  job: QueueJobs[Q],
) => Promise<void>;

/** Shuncha urinishdan keyin ish dead_letters ga o'tadi (~15 daqiqa). */
export const MAX_ATTEMPTS = 10;
/** Fayl yuborish (yuklab olish + yuborish) shu vaqtga sig'adi. */
const JOB_TIMEOUT_SECONDS = 180;
const STALE_WORKER_MS = JOB_TIMEOUT_SECONDS * 1000;

@Injectable()
export class QueueService implements OnModuleInit, BeforeApplicationShutdown {
  private readonly logger = new Logger(QueueService.name);
  private readonly boss: PgBoss;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(DATABASE) private readonly db: Kysely<Database>,
  ) {
    this.boss = new PgBoss({ connectionString: config.DATABASE_URL, max: 5, schedule: false });
    // Tinglovchisiz 'error' hodisasi butun jarayonni yiqitadi.
    this.boss.on('error', (error) => this.logger.error(`Navbat xatosi: ${error.message}`));
  }

  async onModuleInit(): Promise<void> {
    await this.boss.start();
    for (const name of QUEUE_NAMES) {
      await this.boss.createQueue(name, {
        policy: 'key_strict_fifo',
        // Urinishlarni o'zimiz sanaymiz (runJob). pg-boss ishni hech qachon `failed` qilmasin:
        // bunday ish shu suhbatning keyingi hamma ishini to'sib qo'yadi.
        retryLimit: 10_000,
        retryDelay: 2,
        retryBackoff: true,
        retryDelayMax: 300,
        expireInSeconds: JOB_TIMEOUT_SECONDS,
        deleteAfterSeconds: 86_400,
      });
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.boss.stop({ graceful: true, timeout: 8_000 });
  }

  /** Ish faqat berilgan tranzaksiya bilan birga saqlanadi. Bir kalitdagi ishlar ketma-ket bajariladi. */
  async enqueue<Q extends QueueName>(
    trx: Transaction<Database>,
    queue: Q,
    key: string,
    job: QueueJobs[Q],
    delaySeconds = 0,
  ): Promise<void> {
    await this.boss.send(queue, job, {
      singletonKey: key,
      startAfter: delaySeconds,
      db: fromKysely(trx),
    });
  }

  async work<Q extends QueueName>(
    queue: Q,
    handler: JobHandler<Q>,
    onExhausted?: ExhaustedHandler<Q>,
  ): Promise<void> {
    await this.boss.work(
      queue,
      {
        includeMetadata: true,
        localConcurrency: QUEUES[queue].concurrency,
        pollingIntervalSeconds: QUEUES[queue].pollingSeconds,
        // Ish topilgan bo'lsa, keyingisi kutmasdan olinadi: ketma-ket xabarlar sekinlashmaydi.
        burstWhenBatchFull: true,
      },
      async (jobs: JobWithMetadata<QueueJobs[Q]>[]) => {
        for (const job of jobs) await this.runJob(queue, job, handler, onExhausted);
      },
    );
  }

  /** Har bir navbatni o'qiyotgan ishlovchi bormi. */
  isWorking(): boolean {
    const now = Date.now();
    const alive = this.boss
      .getWipData()
      .filter((worker) => now - (worker.lastFetchedOn ?? worker.createdOn) < STALE_WORKER_MS);
    return QUEUE_NAMES.every((name) => alive.some((worker) => worker.name === name));
  }

  /** 10 daqiqadan beri bajarilmagan ishlar. */
  async countLate(): Promise<number> {
    const { rows } = await sql<{ count: number }>`
      SELECT count(*) AS count FROM pgboss.job
      WHERE state IN ('created', 'retry', 'active') AND created_on < now() - interval '10 minutes'
    `.execute(this.db);
    return rows[0]?.count ?? 0;
  }

  private async runJob<Q extends QueueName>(
    queue: Q,
    job: JobWithMetadata<QueueJobs[Q]>,
    handler: JobHandler<Q>,
    onExhausted: ExhaustedHandler<Q> | undefined,
  ): Promise<void> {
    // Bu yerga faqat oxirgi urinishda jarayon o'chib qolgan bo'lsa yetib kelinadi.
    if (job.retryCount >= MAX_ATTEMPTS) {
      return this.bury(queue, job, 'Jarayon ish tugamasdan to\'xtagan', onExhausted);
    }
    try {
      await handler(job.data);
    } catch (error) {
      const attempt = job.retryCount + 1;
      const reason = describeError(error);
      this.logger.warn(
        `${queue}: event=${job.data.eventId} urinish ${attempt}/${MAX_ATTEMPTS}: ${reason}`,
      );
      if (error instanceof PermanentError || attempt >= MAX_ATTEMPTS) {
        return this.bury(queue, job, reason, onExhausted);
      }
      // Asl xato obyektida qo'shimcha maydonlar bo'lishi mumkin, pg-boss ularni bazaga yozadi.
      throw new Error(reason);
    }
  }

  private async bury<Q extends QueueName>(
    queue: Q,
    job: JobWithMetadata<QueueJobs[Q]>,
    reason: string,
    onExhausted: ExhaustedHandler<Q> | undefined,
  ): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('dead_letters')
        .values({
          tenant_id: job.data.tenantId,
          queue,
          inbound_event_id: job.data.eventId,
          message_id: null,
          reason,
          attempts: Math.min(job.retryCount + 1, MAX_ATTEMPTS),
          job: JSON.stringify(job.data),
          job_key: job.singletonKey,
          requeued_at: null,
        })
        .execute();
      await onExhausted?.(trx, job.data);
    });
    this.logger.error(`${queue}: event=${job.data.eventId} dead_letters ga o'tdi`);
  }
}

function describeError(error: unknown): string {
  return (error instanceof Error ? `${error.name}: ${error.message}` : 'Noma\'lum xato').slice(0, 500);
}
