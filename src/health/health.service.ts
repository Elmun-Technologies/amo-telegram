import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { createMigrator, DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';
import { QueueService } from '../queue/queue.service.js';

export type CheckStatus = 'ok' | 'error';

export interface HealthReport {
  status: CheckStatus;
  checks: { database: CheckStatus; migrations: CheckStatus; queue: CheckStatus };
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(QueueService) private readonly queueService: QueueService,
  ) {}

  async check(): Promise<HealthReport> {
    const database = await this.run('database', () => sql`SELECT 1`.execute(this.db));
    const migrations =
      database === 'ok' ? await this.run('migrations', () => this.assertMigrated()) : 'error';
    const queue = await this.run('queue', async () => this.assertWorking());
    const checks = { database, migrations, queue };
    return { status: Object.values(checks).every((c) => c === 'ok') ? 'ok' : 'error', checks };
  }

  private async assertMigrated(): Promise<void> {
    const all = await createMigrator(this.db).getMigrations();
    const pending = all.filter((migration) => !migration.executedAt);
    if (pending.length > 0) {
      throw new Error(`qo'llanmagan migratsiya: ${pending.map((m) => m.name).join(', ')}`);
    }
  }

  private assertWorking(): void {
    if (!this.queueService.isWorking()) throw new Error("ishlovchilar navbatni o'qimayapti");
  }

  /** Sabab faqat logga yoziladi: endpoint ochiq, javobda ichki tafsilot bo'lmasin. */
  private async run(name: string, check: () => Promise<unknown>): Promise<CheckStatus> {
    try {
      await check();
      return 'ok';
    } catch (error) {
      this.logger.error(`${name}: ${error instanceof Error ? error.message : 'xato'}`);
      return 'error';
    }
  }
}
