/** Test uchun soxta qiymatlar. Haqiqiy sir emas. */
export const validEnv = (): Record<string, string> => ({
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
  PUBLIC_BASE_URL: 'https://crm.example.com',
  DATA_ENCRYPTION_KEY: 'a1'.repeat(32),
  MEDIA_URL_SECRET: 'm'.repeat(64),
  TELEGRAM_BOT_TOKEN: `123456:${'T'.repeat(35)}`,
  TELEGRAM_WEBHOOK_SECRET: 'w'.repeat(64),
  ALERT_CHAT_ID: '-1001234567890',
  AMO_MODE: 'mock',
});

export const liveAmoEnv = (): Record<string, string> => ({
  AMO_MODE: 'live',
  AMO_SUBDOMAIN: 'mycompany',
  AMO_ACCESS_TOKEN: 'access-token',
  AMO_CHANNEL_ID: '344a5002-f8ca-454d-af3d-396180102ac7',
  AMO_CHANNEL_SECRET: 'channel-secret',
  AMO_CHANNEL_CODE: 'amo.ext.some_code',
  AMO_CHANNEL_BOT_ID: 'f1910c7f-b1e0-4184-bd09-c7def2a9109a',
});
