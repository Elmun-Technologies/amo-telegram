import { parseArgs } from 'node:util';
import { loadConfig } from '../config/config.js';
import { Encryption } from '../crypto/encryption.js';
import { createDatabase } from '../database/database.js';
import { deleteClient, findClients } from '../privacy/clients.js';
import { positiveId, run, UsageError } from './run.js';

const USAGE = `Mijoz ma'lumotlari:
  client find "Ism yoki @username"
  client delete --telegram-id ID`;

run(async () => {
  const { positionals, values } = parse();
  const [command, query] = positionals;
  if (command !== 'delete' && !(command === 'find' && query)) throw new UsageError(USAGE);
  const telegramId = command === 'delete' ? positiveId(values['telegram-id'], USAGE) : undefined;

  const config = loadConfig(process.env);
  const db = createDatabase(config.DATABASE_URL, (error) => console.error(error.message));
  const encryption = new Encryption(config.DATA_ENCRYPTION_KEY);
  try {
    if (telegramId === undefined) {
      console.table(await findClients(db, encryption, query!));
      return;
    }
    const { conversations, events } = await deleteClient(db, encryption, telegramId);
    console.log(`O'chirildi: ${conversations} ta suhbat, ${events} ta webhook mazmuni`);
    console.log("amoCRM va Telegram'dagi nusxa qoladi, u yerdan alohida o'chiring.");
  } finally {
    await db.destroy();
  }
});

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: { 'telegram-id': { type: 'string' } },
    });
  } catch {
    throw new UsageError(USAGE);
  }
}
