import { loadDatabaseUrl } from '../config/config.js';
import { createDatabase, createMigrator } from '../database/database.js';
import { run } from './run.js';

run(async () => {
  const db = createDatabase(loadDatabaseUrl(process.env), (error) => console.error(error.message));
  try {
    const { error, results = [] } = await createMigrator(db).migrateToLatest();
    for (const result of results) {
      console.log(`${result.migrationName}: ${result.status}`);
    }
    if (error) throw error;
    if (results.length === 0) console.log("Yangi migratsiya yo'q");
  } finally {
    await db.destroy();
  }
});
