import { AmoChatApi } from '../amocrm/chat-api.js';
import { connectChannel } from '../amocrm/connect-channel.js';
import { AmoRestApi } from '../amocrm/rest-api.js';
import { loadConfig } from '../config/config.js';
import { createDatabase } from '../database/database.js';
import { run, UsageError } from './run.js';

run(async () => {
  if (process.argv[2] !== 'connect') throw new UsageError('amo connect');

  const config = loadConfig(process.env);
  if (config.AMO_MODE !== 'live') throw new UsageError('Avval .env da AMO_MODE=live qiling');

  const db = createDatabase(config.DATABASE_URL, (error) => console.error(error.message));
  try {
    const account = await connectChannel(
      db,
      config.AMO_SUBDOMAIN,
      new AmoRestApi(config.AMO_SUBDOMAIN, config.AMO_ACCESS_TOKEN),
      new AmoChatApi({
        id: config.AMO_CHANNEL_ID,
        secret: config.AMO_CHANNEL_SECRET,
        botId: config.AMO_CHANNEL_BOT_ID,
      }),
    );
    console.log(`Kanal ulandi: ${account.name} (${account.id})`);
  } finally {
    await db.destroy();
  }
});
