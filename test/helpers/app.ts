import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Kysely } from 'kysely';
import { AppModule } from '../../src/app.module.js';
import { setupApp } from '../../src/app.setup.js';
import { loadConfig } from '../../src/config/config.js';
import { createDatabase, createMigrator } from '../../src/database/database.js';
import type { Database } from '../../src/database/schema.js';
import { TelegramApi } from '../../src/telegram/telegram-api.js';
import { createTestDatabase } from './database.js';
import { validEnv } from './env.js';

/** Test tugaganda teskari tartibda tozalanadi. */
export class Cleanup {
  private readonly tasks: Array<() => Promise<unknown>> = [];

  add(task: () => Promise<unknown>): void {
    this.tasks.push(task);
  }

  async run(): Promise<void> {
    for (const task of this.tasks.splice(0).reverse()) await task();
  }
}

export async function newDatabase(
  cleanup: Cleanup,
  { migrate = true } = {},
): Promise<{ url: string; db: Kysely<Database>; drop: () => Promise<void> }> {
  const { url, drop } = await createTestDatabase();
  cleanup.add(drop);
  const db = createDatabase(url, () => undefined);
  cleanup.add(() => db.destroy());
  if (migrate) {
    const { error } = await createMigrator(db).migrateToLatest();
    if (error) throw error;
  }
  return { url, db, drop };
}

export async function startApp(
  cleanup: Cleanup,
  databaseUrl: string,
  telegramHost = 'http://127.0.0.1:1',
): Promise<string> {
  const config = loadConfig({ ...validEnv(), LOG_LEVEL: 'error', DATABASE_URL: databaseUrl });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(TelegramApi)
    .useValue(new TelegramApi(config.TELEGRAM_BOT_TOKEN, telegramHost))
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  setupApp(app);
  cleanup.add(() => app.close());
  await app.listen(0, '127.0.0.1');
  return `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

/** Bot API o'rnidagi server: javobni test belgilaydi, so'rovlar yozib boriladi. */
export async function startTelegramMock(cleanup: Cleanup) {
  const mock = {
    url: '',
    calls: [] as Array<{ method: string; params: Record<string, unknown> }>,
    reply: (_params: Record<string, unknown>): { status: number; body: unknown } => ({
      status: 500,
      body: { ok: false, error_code: 500, description: 'Internal Server Error' },
    }),
  };
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const params = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
      mock.calls.push({ method: request.url?.split('/').at(-1) ?? '', params });
      const { status, body } = mock.reply(params);
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.add(() => new Promise((resolve) => server.close(resolve)));
  mock.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return mock;
}
