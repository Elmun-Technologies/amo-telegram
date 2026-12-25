import { Kysely, PostgresDialect } from 'kysely';
import { Migrator } from 'kysely/migration';
import pg from 'pg';
import { migrations } from './migrations/index.js';
import type { Database } from './schema.js';

/** Nest'da baza ulanishini inject qilish uchun token. */
export const DATABASE = Symbol('DATABASE');

/** Telegram ID'lari 52 bitgacha, ya'ni number'ga xavfsiz sig'adi. Sig'masa, jim buzilmasin. */
export function parseBigint(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new RangeError('bigint qiymat xavfsiz number chegarasidan tashqarida');
  }
  return parsed;
}

const types: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
    oid === pg.types.builtins.INT8 && format !== 'binary'
      ? parseBigint
      : pg.types.getTypeParser(oid, format as 'text')) as pg.CustomTypesConfig['getTypeParser'],
};

export function createDatabase(
  connectionString: string,
  onPoolError: (error: Error) => void,
): Kysely<Database> {
  const pool = new pg.Pool({
    connectionString,
    types,
    max: 10,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 15_000,
  });
  // Bo'sh turgan ulanish uzilsa, pool 'error' chiqaradi. Tinglovchisiz jarayon yiqiladi.
  pool.on('error', onPoolError);
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}

export function createMigrator(db: Kysely<Database>): Migrator {
  return new Migrator({ db, provider: { getMigrations: async () => migrations } });
}
