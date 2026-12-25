import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { loadConfig } from '../../src/config/config.js';
import { createDatabase, createMigrator } from '../../src/database/database.js';
import { createTestDatabase } from '../helpers/database.js';
import { validEnv } from '../helpers/env.js';

const cleanups: Array<() => Promise<unknown>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function getHealth(databaseUrl: string): Promise<{ status: number; body: unknown }> {
  const config = loadConfig({ ...validEnv(), LOG_LEVEL: 'error', DATABASE_URL: databaseUrl });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register(config)],
  }).compile();
  const app: INestApplication = moduleRef.createNestApplication({ logger: false });
  cleanups.push(() => app.close());
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}/health`);
  return { status: response.status, body: await response.json() };
}

async function newDatabase(): Promise<string> {
  const { url, drop } = await createTestDatabase();
  cleanups.push(drop);
  return url;
}

describe('GET /health', () => {
  it('baza va migratsiya joyida: 200', async () => {
    const url = await newDatabase();
    const db = createDatabase(url, () => undefined);
    await createMigrator(db).migrateToLatest();
    await db.destroy();
    expect(await getHealth(url)).toEqual({
      status: 200,
      body: { status: 'ok', checks: { database: 'ok', migrations: 'ok' } },
    });
  });

  it("migratsiya qo'llanmagan: 503", async () => {
    expect(await getHealth(await newDatabase())).toEqual({
      status: 503,
      body: { status: 'error', checks: { database: 'ok', migrations: 'error' } },
    });
  });

  it("baza yo'q: servis yiqilmaydi, 503 qaytaradi va sababni oshkor qilmaydi", async () => {
    expect(await getHealth('postgres://nobody:secret@127.0.0.1:1/none')).toEqual({
      status: 503,
      body: { status: 'error', checks: { database: 'error', migrations: 'error' } },
    });
  });
});
