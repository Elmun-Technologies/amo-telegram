import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { PeriodicTask } from '../scheduling/periodic-task.js';

const INTERVAL_MS = 60 * 60_000;

/** Muddati o'tgan mazmunni o'chiradi, ID va statuslar qoladi (CLAUDE.md, 12-qaror). */
@Injectable()
export class RetentionService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RetentionService.name);
  private readonly task = new PeriodicTask(
    () => this.purge(),
    INTERVAL_MS,
    (error) =>
      this.logger.error(`Eski ma'lumot tozalanmadi: ${error instanceof Error ? error.message : 'xato'}`),
  );

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    this.task.start();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.task.stop();
  }

  private async purge(): Promise<void> {
    const expired = sql<Date>`now() - make_interval(days => ${this.config.DATA_RETENTION_DAYS})`;
    const events = await this.db
      .updateTable('inbound_events')
      .set({ payload_enc: null })
      .where('payload_enc', 'is not', null)
      .where('received_at', '<', expired)
      .executeTakeFirst();
    // `updated_at`: yaqinda tahrirlangan eski xabarning fayli hali yuklab olinayotgan bo'lishi mumkin.
    const messages = await this.db
      .updateTable('messages')
      .set({ content_enc: null })
      .where('content_enc', 'is not', null)
      .where('updated_at', '<', expired)
      .executeTakeFirst();
    const total = events.numUpdatedRows + messages.numUpdatedRows;
    if (total > 0n) this.logger.log(`Muddati o'tgan mazmun o'chirildi: ${total} ta yozuv`);
  }
}
