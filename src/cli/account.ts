import { parseArgs } from 'node:util';
import { loadDatabaseUrl } from '../config/config.js';
import { createDatabase } from '../database/database.js';
import { allowAccount, blockAccount, listAccounts } from '../telegram/accounts.js';
import { run, UsageError } from './run.js';

const USAGE = `Lichkalar ruxsat ro'yxati:
  account allow --telegram-id ID --label "Sotuv 1" [--subdomain mycompany]
  account block --telegram-id ID
  account list
--subdomain berilmasa, AMO_SUBDOMAIN olinadi.`;

run(async () => {
  const { positionals, values } = parse();
  const db = createDatabase(loadDatabaseUrl(process.env), (error) => console.error(error.message));
  try {
    switch (positionals[0]) {
      case 'allow': {
        const subdomain = values.subdomain ?? process.env['AMO_SUBDOMAIN'];
        if (!values.label || !subdomain) throw new UsageError(USAGE);
        const telegramUserId = telegramId(values['telegram-id']);
        await allowAccount(db, { subdomain, telegramUserId, label: values.label });
        console.log(`Ruxsat berildi: ${telegramUserId}`);
        break;
      }
      case 'block': {
        const telegramUserId = telegramId(values['telegram-id']);
        const found = await blockAccount(db, telegramUserId);
        if (!found) throw new UsageError(`Ro'yxatda yo'q: ${telegramUserId}`);
        console.log(`Bloklandi: ${telegramUserId}`);
        break;
      }
      case 'list':
        console.table(await listAccounts(db));
        break;
      default:
        throw new UsageError(USAGE);
    }
  } finally {
    await db.destroy();
  }
});

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        'telegram-id': { type: 'string' },
        label: { type: 'string' },
        subdomain: { type: 'string' },
      },
    });
  } catch {
    throw new UsageError(USAGE);
  }
}

function telegramId(value: string | undefined): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new UsageError(USAGE);
  return id;
}
