import { loadConfig } from '../config/config.js';
import { ALLOWED_UPDATES } from '../telegram/telegram.schema.js';
import { TelegramApi, webhookUrl } from '../telegram/telegram-api.js';
import { run, UsageError } from './run.js';

run(async () => {
  const command = process.argv[2];
  if (command !== 'set' && command !== 'info') throw new UsageError('webhook set | webhook info');

  const config = loadConfig(process.env);
  const api = new TelegramApi(config.TELEGRAM_BOT_TOKEN);
  if (command === 'set') {
    const bot = await api.getMe();
    if (!bot.can_connect_to_business) {
      throw new UsageError("Botda Secretary Mode o'chiq. @BotFather → Bot Settings orqali yoqing.");
    }
    await api.setWebhook({
      url: webhookUrl(config.PUBLIC_BASE_URL),
      secret_token: config.TELEGRAM_WEBHOOK_SECRET,
      allowed_updates: ALLOWED_UPDATES,
      // Yangilanishlar ketma-ket keladi, suhbat tartibi buzilmaydi.
      max_connections: 1,
    });
    console.log(`Webhook o'rnatildi: @${bot.username ?? '?'}`);
  }
  console.log(await api.getWebhookInfo());
});
