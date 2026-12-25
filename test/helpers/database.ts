import { randomBytes } from 'node:crypto';
import pg from 'pg';

/** Har test fayli o'z bazasida ishlaydi: parallel fayllar bir-biriga xalaqit bermaydi. */
export async function createTestDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const adminUrl = process.env['TEST_DATABASE_URL'];
  if (!adminUrl) {
    throw new Error("TEST_DATABASE_URL kerak. Avval `npm run test:db` ni ishga tushiring (CLAUDE.md)");
  }
  const name = `test_${randomBytes(6).toString('hex')}`;
  const run = async (query: string): Promise<void> => {
    const client = new pg.Client({ connectionString: adminUrl });
    await client.connect();
    try {
      await client.query(query);
    } finally {
      await client.end();
    }
  };
  await run(`CREATE DATABASE ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return { url: url.href, drop: () => run(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`) };
}
