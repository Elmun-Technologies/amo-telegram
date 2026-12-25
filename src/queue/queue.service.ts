import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import type { Kysely, Transaction } from 'kysely';
import { fromKysely, type JobWithMetadata, PgBoss } from 'pg-boss';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { PermanentError } from './permanent-error.js';

export const TELEGRAM_EVENTS = 'telegram-events';
const QUEUES = [TELEGRAM_EVENTS] as const;
export type QueueName = (typeof QUEUES)[number];

export interface EventJob {
  tenantId: number;
  accountId: number;
  eventId: number;
}

export type JobHandler = (job: EventJob) => Promise<void>;

/** Shuncha urinishdan keyin ish dead_letters ga o'tadi (~15 daqiqa). */
export const MAX_ATTEMPTS = 10;
const STALE_WORKER_MS = 60_000;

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
    for (const name of QUEUES) {
      await this.boss.createQueue(name, {
        policy: 'key_strict_fifo',
        // Urinishlarni o'zimiz sanaymiz (runJob). pg-boss ishni hech qachon `failed` qilmasin:
        // bunday ish shu suhbatning keyingi hamma ishini to'sib qo'yadi.
        retryLimit: 10_000,
        retryDelay: 2,
        retryBackoff: true,
        retryDelayMax: 300,
        expireInSeconds: 120,
        deleteAfterSeconds: 86_400,
      });
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.boss.stop({ graceful: true, timeout: 8_000 });
  }

  /** Ish faqat berilgan tranzaksiya bilan birga saqlanadi. Bir kalitdagi ishlar ketma-ket bajariladi. */
  async enqueue(
    trx: Transaction<Database>,
    queue: QueueName,
    conversationKey: string,
    job: EventJob,
  ): Promise<void> {
    await this.boss.send(queue, job, { singletonKey: conversationKey, db: fromKysely(trx) });
  }

  async work(queue: QueueName, handler: JobHandler): Promise<void> {
    await this.boss.work(
      queue,
      {
        includeMetadata: true,
        localConcurrency: 4,
        pollingIntervalSeconds: 0.5,
        // Ish topilgan bo'lsa, keyingisi kutmasdan olinadi: ketma-ket xabarlar sekinlashmaydi.
        burstWhenBatchFull: true,
      },
      async (jobs: JobWithMetadata<EventJob>[]) => {
        for (const job of jobs) await this.runJob(queue, job, handler);
      },
    );
  }

  /** Ishlovchilar navbatni o'qiyaptimi. */
  isWorking(): boolean {
    const now = Date.now();
    return this.boss
      .getWipData()
      .some((worker) => now - (worker.lastFetchedOn ?? worker.createdOn) < STALE_WORKER_MS);
  }

  private async runJob(
    queue: QueueName,
    job: JobWithMetadata<EventJob>,
    handler: JobHandler,
  ): Promise<void> {
    // Bu yerga faqat oxirgi urinishda jarayon o'chib qolgan bo'lsa yetib kelinadi.
    if (job.retryCount >= MAX_ATTEMPTS) {
      return this.bury(queue, job, 'Jarayon ish tugamasdan to\'xtagan');
    }
    try {
      await handler(job.data);
    } catch (error) {
      const attempt = job.retryCount + 1;
      const reason = describeError(error);
      this.logger.warn(
        `${queue}: event=${job.data.eventId} urinish ${attempt}/${MAX_ATTEMPTS}: ${reason}`,
      );
      if (error instanceof PermanentError || attempt >= MAX_ATTEMPTS) return this.bury(queue, job, reason);
      // Asl xato obyektida qo'shimcha maydonlar bo'lishi mumkin, pg-boss ularni bazaga yozadi.
      throw new Error(reason);
    }
  }

  private async bury(
    queue: QueueName,
    job: JobWithMetadata<EventJob>,
    reason: string,
  ): Promise<void> {
    await this.db
      .insertInto('dead_letters')
      .values({
        tenant_id: job.data.tenantId,
        queue,
        inbound_event_id: job.data.eventId,
        message_id: null,
        reason,
        attempts: Math.min(job.retryCount + 1, MAX_ATTEMPTS),
        requeued_at: null,
      })
      .execute();
    this.logger.error(`${queue}: event=${job.data.eventId} dead_letters ga o'tdi`);
  }
}

function describeError(error: unknown): string {
  return (error instanceof Error ? `${error.name}: ${error.message}` : 'Noma\'lum xato').slice(0, 500);
}
