import { loadConfig } from '../config/config.js';
import { TelegramApi } from '../telegram/telegram-api.js';
import { run, UsageError } from './run.js';

run(async () => {
  if (process.argv[2] !== 'test') throw new UsageError('alert test');
  const config = loadConfig(process.env);
  await new TelegramApi(config.TELEGRAM_BOT_TOKEN).sendMessage(
    config.ALERT_CHAT_ID,
    '✅ Sinov: ogohlantirishlar shu chatga keladi',
  );
  console.log('Yuborildi');
});
