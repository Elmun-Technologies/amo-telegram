import { parseArgs } from 'node:util';
import { loadConfig } from '../config/config.js';
import { createDatabase } from '../database/database.js';
import { listDeadLetters, retryDeadLetters } from '../queue/dead-letters.js';
import { QueueService } from '../queue/queue.service.js';
import { positiveId, run, UsageError } from './run.js';

const USAGE = `Bajarilmay qolgan ishlar:
  dead-letters list
  dead-letters retry --id ID
  dead-letters retry --all`;

run(async () => {
  const { positionals, values } = parse();
  const command = positionals[0];
  const isRetry = command === 'retry' && Boolean(values.id) !== Boolean(values.all);
  if (command !== 'list' && !isRetry) throw new UsageError(USAGE);
  const id = values.id === undefined ? undefined : positiveId(values.id, USAGE);

  const config = loadConfig(process.env);
  const db = createDatabase(config.DATABASE_URL, (error) => console.error(error.message));
  try {
    if (command === 'list') {
      console.table(await listDeadLetters(db));
      return;
    }
    const queue = new QueueService(config, db);
    await queue.onModuleInit();
    try {
      const { requeued, skipped } = await retryDeadLetters(db, queue, id);
      console.log(`Navbatga qaytarildi: ${requeued.length} ta`);
      for (const { id, why } of skipped) console.log(`O'tkazib yuborildi: ${id} (${why})`);
    } finally {
      await queue.beforeApplicationShutdown();
    }
  } finally {
    await db.destroy();
  }
});

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: { id: { type: 'string' }, all: { type: 'boolean' } },
    });
  } catch {
    throw new UsageError(USAGE);
  }
}
