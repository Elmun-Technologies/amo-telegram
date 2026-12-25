import { parseArgs } from 'node:util';
import { bindAccount } from '../amocrm/bind-account.js';
import { AmoChatApi } from '../amocrm/chat-api.js';
import { connectChannel } from '../amocrm/connect-channel.js';
import { AmoRestApi } from '../amocrm/rest-api.js';
import { loadConfig } from '../config/config.js';
import { createDatabase } from '../database/database.js';
import { positiveId, run, UsageError } from './run.js';

const USAGE = `amoCRM sozlamalari:
  amo connect                          kanalni akkauntga ulash
  amo users                            menejerlar va ularning ID'lari
  amo bind --telegram-id ID --user ID  lichkaga manba ochish va menejerni bog'lash`;

run(async () => {
  const { positionals, values } = parse();
  const command = positionals[0];
  if (!['connect', 'users', 'bind'].includes(command ?? '')) throw new UsageError(USAGE);

  const config = loadConfig(process.env);
  if (config.AMO_MODE !== 'live') throw new UsageError('Avval .env da AMO_MODE=live qiling');
  const rest = new AmoRestApi(config.AMO_SUBDOMAIN, config.AMO_ACCESS_TOKEN);

  if (command === 'users') {
    const users = await rest.getUsers();
    console.table(users.map(({ id, name, amojo_id }) => ({ id, name, chat: Boolean(amojo_id) })));
    return;
  }

  const db = createDatabase(config.DATABASE_URL, (error) => console.error(error.message));
  try {
    if (command === 'bind') {
      const { label, manager } = await bindAccount(db, rest, {
        subdomain: config.AMO_SUBDOMAIN,
        telegramUserId: positiveId(values['telegram-id'], USAGE),
        amoUserId: positiveId(values.user, USAGE),
        channelCode: config.AMO_CHANNEL_CODE,
      });
      console.log(`Bog'landi: ${label} → ${manager.name}`);
      return;
    }
    const channel = new AmoChatApi({
      id: config.AMO_CHANNEL_ID,
      secret: config.AMO_CHANNEL_SECRET,
      botId: config.AMO_CHANNEL_BOT_ID,
    });
    const account = await connectChannel(db, config.AMO_SUBDOMAIN, rest, channel);
    console.log(`Kanal ulandi: ${account.name} (${account.id})`);
  } finally {
    await db.destroy();
  }
});

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: { 'telegram-id': { type: 'string' }, user: { type: 'string' } },
    });
  } catch {
    throw new UsageError(USAGE);
  }
}
