import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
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
import { QueueService } from '../queue/queue.service.js';
import { PeriodicTask } from '../scheduling/periodic-task.js';
import { ConnectionService } from '../telegram/connection.service.js';
import { TelegramApi, webhookUrl } from '../telegram/telegram-api.js';
import {
  accountProblems,
  backlogProblems,
  backupProblems,
  deadLetterProblems,
  rejectedProblems,
  tokenExpiry,
  tokenProblems,
  webhookProblems,
} from './checks.js';
import { type Problem, ProblemTracker } from './problem-tracker.js';

const INTERVAL_MS = 60_000;
/** Telegram xabari chegarasi 4096 belgi. */
const MAX_TEXT = 4_000;

/** Muammolarni egasining alohida chatiga yozadi. Server o'chishini tashqi monitoring kuzatadi. */
@Injectable()
export class MonitorService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(MonitorService.name);
  private readonly tracker = new ProblemTracker();
  private readonly startedAt = Date.now();
  private readonly task = new PeriodicTask(
    () => this.check(),
    INTERVAL_MS,
    (error) => this.logger.error(`Ogohlantirish yuborilmadi: ${describe(error)}`),
  );

  /** Kalit muammo kalitining boshi bilan bir xil bo'lsin (ProblemTracker shunga tayanadi). */
  private readonly checks: Record<string, () => Promise<Problem[]>> = {
    database: () => this.checkDatabase(),
    queue: async () => this.checkQueue(),
    backlog: () => this.checkBacklog(),
    dead: () => this.checkDeadLetters(),
    accounts: () => this.checkAccounts(),
    rejected: async () => rejectedProblems(this.connections.recentlyRejected()),
    webhook: async () =>
      webhookProblems(
        await this.telegram.getWebhookInfo(),
        webhookUrl(this.config.PUBLIC_BASE_URL),
        Date.now(),
      ),
    token: async () =>
      this.config.AMO_MODE === 'live'
        ? tokenProblems(tokenExpiry(this.config.AMO_ACCESS_TOKEN), Date.now())
        : [],
    backup: () => this.checkBackup(),
  };

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(ConnectionService) private readonly connections: ConnectionService,
    @Inject(TelegramApi) private readonly telegram: TelegramApi,
  ) {}

  onApplicationBootstrap(): void {
    // Ishga tushgan zahoti emas: to'xtab turgan paytda yig'ilgan xabarlar avval ishlansin.
    this.task.start(INTERVAL_MS);
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.task.stop();
  }

  async check(): Promise<void> {
    const problems: Problem[] = [];
    const failed = new Set<string>();
    for (const [name, run] of Object.entries(this.checks)) {
      try {
        problems.push(...(await run()));
      } catch (error) {
        failed.add(name);
        this.logger.warn(`Tekshirib bo'lmadi: ${name}: ${describe(error)}`);
      }
    }
    const report = this.tracker.report(problems, failed, Date.now());
    if (!report) return;
    await this.telegram.sendMessage(this.config.ALERT_CHAT_ID, report.text.slice(0, MAX_TEXT));
    report.confirm();
  }

  private async checkDatabase(): Promise<Problem[]> {
    try {
      await sql`SELECT 1`.execute(this.db);
      return [];
    } catch {
      const text = "Baza javob bermayapti, xabarlar qabul qilinmayapti. Serverda `docker compose ps` ni tekshiring.";
      return [{ key: 'database:down', text, resolved: 'Baza yana ishlayapti' }];
    }
  }

  private checkQueue(): Problem[] {
    if (this.queue.isWorking()) return [];
    const text = "Navbat to'xtagan, xabarlar uzatilmayapti. Serverda `docker compose restart app` ni bajaring.";
    return [{ key: 'queue:stopped', text, resolved: 'Navbat yana ishlayapti' }];
  }

  private async checkBacklog(): Promise<Problem[]> {
    return backlogProblems(await this.queue.countLate());
  }

  private async checkDeadLetters(): Promise<Problem[]> {
    const rows = await this.db
      .selectFrom('dead_letters')
      .select((eb) => ['queue', eb.fn.countAll().$castTo<number>().as('count')])
      .where('requeued_at', 'is', null)
      .where('created_at', '>', sql<Date>`now() - interval '24 hours'`)
      .groupBy('queue')
      .orderBy('queue')
      .execute();
    return deadLetterProblems(rows);
  }

  private async checkAccounts(): Promise<Problem[]> {
    const accounts = await this.db
      .selectFrom('telegram_accounts as a')
      .leftJoin('business_connections as c', (join) =>
        join.onRef('c.telegram_account_id', '=', 'a.id').on('c.is_enabled', '=', true),
      )
      .select(['a.id', 'a.label', 'c.can_reply'])
      .where('a.is_allowed', '=', true)
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom('business_connections as any')
            .select('any.id')
            .whereRef('any.telegram_account_id', '=', 'a.id'),
        ),
      )
      .execute();
    return accountProblems(accounts);
  }

  private async checkBackup(): Promise<Problem[]> {
    const directory = this.config.BACKUP_DIR;
    if (!directory) return [];
    const names = (await readdir(directory)).filter((name) => name.endsWith('.dump'));
    const times = await Promise.all(
      names.map(async (name) => (await stat(join(directory, name))).mtimeMs),
    );
    const newest = times.length > 0 ? Math.max(...times) : undefined;
    return backupProblems(newest, this.startedAt, Date.now());
  }
}

const describe = (error: unknown): string => (error instanceof Error ? error.message : 'xato');
