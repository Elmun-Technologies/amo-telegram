import { ConfigError, loadDatabaseUrl } from '../config/config.js';
import { createDatabase, createMigrator } from '../database/database.js';

async function migrate(): Promise<void> {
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
}

migrate().catch((error: unknown) => {
  console.error(error instanceof ConfigError ? error.message : error);
  process.exit(1);
});
