import type { Migration } from 'kysely/migration';
import * as initial from './001-initial.js';
import * as operations from './002-operations.js';

/** Tartib kalit nomi bo'yicha. Qo'llangan migratsiya o'zgartirilmaydi, yangisi qo'shiladi. */
export const migrations: Record<string, Migration> = {
  '001-initial': initial,
  '002-operations': operations,
};
