import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { createMigrator, DATABASE } from '../database/database.js';
import type { Database } from '../database/schema.js';

export type CheckStatus = 'ok' | 'error';

export interface HealthReport {
  status: CheckStatus;
  checks: { database: CheckStatus; migrations: CheckStatus };
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(@Inject(DATABASE) private readonly db: Kysely<Database>) {}

  async check(): Promise<HealthReport> {
    const database = await this.run('database', () => sql`SELECT 1`.execute(this.db));
    const migrations =
      database === 'ok' ? await this.run('migrations', () => this.assertMigrated()) : 'error';
    return {
      status: database === 'ok' && migrations === 'ok' ? 'ok' : 'error',
      checks: { database, migrations },
    };
  }

  private async assertMigrated(): Promise<void> {
    const all = await createMigrator(this.db).getMigrations();
    const pending = all.filter((migration) => !migration.executedAt);
    if (pending.length > 0) {
      throw new Error(`qo'llanmagan migratsiya: ${pending.map((m) => m.name).join(', ')}`);
    }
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
