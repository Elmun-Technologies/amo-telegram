import { afterEach, describe, expect, it } from 'vitest';
import { Cleanup, newDatabase, startApp } from '../helpers/app.js';

const cleanup = new Cleanup();
afterEach(() => cleanup.run());

const getHealth = async (url: string) => {
  const response = await fetch(`${url}/health`);
  return { status: response.status, body: await response.json() };
};

describe('GET /health', () => {
  it('hammasi joyida: 200', async () => {
    const { url } = await newDatabase(cleanup);
    expect(await getHealth(await startApp(cleanup, url))).toEqual({
      status: 200,
      body: { status: 'ok', checks: { database: 'ok', migrations: 'ok', queue: 'ok' } },
    });
  });

  it("migratsiya qo'llanmagan: 503", async () => {
    const { url } = await newDatabase(cleanup, { migrate: false });
    expect(await getHealth(await startApp(cleanup, url))).toEqual({
      status: 503,
      body: { status: 'error', checks: { database: 'ok', migrations: 'error', queue: 'ok' } },
    });
  });

  it("baza ish paytida yo'qoldi: servis yiqilmaydi, 503 qaytaradi", async () => {
    const { url, drop } = await newDatabase(cleanup);
    const app = await startApp(cleanup, url);
    await drop();
    expect(await getHealth(app)).toMatchObject({
      status: 503,
      body: { status: 'error', checks: { database: 'error', migrations: 'error' } },
    });
  });
});
