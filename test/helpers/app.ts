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
import { AMO_REST, type AmoRestApi } from '../../src/amocrm/rest-api.js';
import { AmoFiles } from '../../src/media/amo-files.js';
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
  { telegramHost = 'http://127.0.0.1:1', amo = new MockAmoChat() as AmoChat, rest = null as AmoRestApi | null } = {},
): Promise<string> {
  const config = loadConfig({ ...validEnv(), LOG_LEVEL: 'error', DATABASE_URL: databaseUrl });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(TelegramApi)
    .useValue(new TelegramApi(config.TELEGRAM_BOT_TOKEN, telegramHost))
    .overrideProvider(AMO_CHAT)
    .useValue(amo)
    .overrideProvider(AMO_REST)
    .useValue(rest)
    // Lokal mock server http va IP manzilda ishlaydi. Haqiqiy tekshiruv: test/unit/media.test.ts.
    .overrideProvider(AmoFiles)
    .useValue(new AmoFiles((url) => url.hostname === '127.0.0.1'))
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false, rawBody: true });
  setupApp(app);
  cleanup.add(() => app.close());
  await app.listen(0, '127.0.0.1');
  return `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

export interface Reply {
  status: number;
  /** Buffer o'zgarishsiz, qolgani JSON bo'lib qaytadi. */
  body: unknown;
  headers?: Record<string, string>;
}

/** Tashqi API o'rnidagi lokal server. Javob `undefined` bo'lsa, ulanish javobsiz uziladi. */
export async function startServer(
  cleanup: Cleanup,
  handle: (request: IncomingMessage, body: string) => Reply | undefined | Promise<Reply | undefined>,
): Promise<string> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', async () => {
      const reply = await handle(request, Buffer.concat(chunks).toString());
      if (!reply) return request.socket.destroy();
      const { status, body, headers = {} } = reply;
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      if (status === 204) return response.end();
      response.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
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
    /** Telegram serveridagi fayllar: `file_id` (u `file_path` ham) → mazmuni. */
    files: new Map<string, Buffer>(),
    reply: (_params: Record<string, unknown>, _method: string): Reply | undefined => ({
      status: 500,
      body: { ok: false, error_code: 500, description: 'Internal Server Error' },
    }),
  };
  mock.url = await startServer(cleanup, async (request, body) => {
    const method = request.url?.split('/').at(-1) ?? '';
    if (request.url?.startsWith('/file/bot')) {
      const file = mock.files.get(method);
      return file ? { status: 200, body: file } : { status: 404, body: {} };
    }
    const params = await parseParams(request, body);
    mock.calls.push({ method, params });
    if (method !== 'getFile') return mock.reply(params, method);
    const id = String(params['file_id']);
    return mock.files.has(id)
      ? { status: 200, body: { ok: true, result: { file_id: id, file_path: id } } }
      : { status: 400, body: { ok: false, error_code: 400, description: 'Bad Request: wrong file_id' } };
  });
  return mock;
}

/** JSON yoki multipart. Fayl `{ name, type, text }` ko'rinishida qaytadi. */
async function parseParams(
  { headers }: IncomingMessage,
  body: string,
): Promise<Record<string, unknown>> {
  const type = headers['content-type'] ?? '';
  if (!type.startsWith('multipart/')) return JSON.parse(body) as Record<string, unknown>;
  const form = await new Response(body, { headers: { 'content-type': type } }).formData();
  const params: Record<string, unknown> = {};
  for (const [key, value] of form) {
    params[key] =
      typeof value === 'string'
        ? value
        : { name: value.name, type: value.type, text: await value.text() };
  }
  return params;
}
