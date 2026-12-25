import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Kysely } from 'kysely';
import { AMO_CHAT, type AmoChat, MockAmoChat } from '../../src/amocrm/chat-api.js';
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
  { telegramHost = 'http://127.0.0.1:1', amo = new MockAmoChat() as AmoChat } = {},
): Promise<string> {
  const config = loadConfig({ ...validEnv(), LOG_LEVEL: 'error', DATABASE_URL: databaseUrl });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(TelegramApi)
    .useValue(new TelegramApi(config.TELEGRAM_BOT_TOKEN, telegramHost))
    .overrideProvider(AMO_CHAT)
    .useValue(amo)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false, rawBody: true });
  setupApp(app);
  cleanup.add(() => app.close());
  await app.listen(0, '127.0.0.1');
  return `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

export interface Reply {
  status: number;
  body: unknown;
}

/** Tashqi API o'rnidagi lokal server. Javob `undefined` bo'lsa, ulanish javobsiz uziladi. */
export async function startServer(
  cleanup: Cleanup,
  handle: (request: IncomingMessage, body: string) => Reply | undefined,
): Promise<string> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const reply = handle(request, Buffer.concat(chunks).toString());
      if (!reply) return request.socket.destroy();
      response
        .writeHead(reply.status, { 'content-type': 'application/json' })
        .end(reply.status === 204 ? undefined : JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.add(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Bot API: javobni test belgilaydi, so'rovlar yozib boriladi. */
export async function startTelegramMock(cleanup: Cleanup) {
  const mock = {
    url: '',
    calls: [] as Array<{ method: string; params: Record<string, unknown> }>,
    reply: (_params: Record<string, unknown>): Reply | undefined => ({
      status: 500,
      body: { ok: false, error_code: 500, description: 'Internal Server Error' },
    }),
  };
  mock.url = await startServer(cleanup, (request, body) => {
    const params = JSON.parse(body) as Record<string, unknown>;
    mock.calls.push({ method: request.url?.split('/').at(-1) ?? '', params });
    return mock.reply(params);
  });
  return mock;
}
