import { z } from 'zod';

/** Compose bo'sh qatorni ham o'zgaruvchi sifatida beradi: uni "berilmagan" deb hisoblaymiz. */
const withoutEmpty = (env: NodeJS.ProcessEnv): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).filter((e): e is [string, string] => (e[1]?.trim() ?? '') !== ''),
  );

const secret = z.string().min(32, 'kamida 32 belgi (openssl rand -hex 32)');

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'postgres:// manzil kerak' }),
  PUBLIC_BASE_URL: z
    .url({ protocol: /^https$/, error: 'https:// manzil kerak' })
    .transform((url) => url.replace(/\/+$/, '')),

  DATA_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-f]{64}$/i, '64 ta hex belgi kerak (openssl rand -hex 32)'),
  MEDIA_URL_SECRET: secret,
  DATA_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),

  TELEGRAM_BOT_TOKEN: z.string().regex(/^\d+:[\w-]{30,}$/, "bot token formatiga o'xshamaydi"),
  // Telegram faqat shu belgilarni qabul qiladi, 256 tagacha.
  TELEGRAM_WEBHOOK_SECRET: secret.regex(/^[\w-]{1,256}$/, 'faqat A-Z a-z 0-9 _ -, 256 tagacha'),
  ALERT_CHAT_ID: z.coerce.number().int(),
  /** Compose beradi: oxirgi backup vaqti shu papkadan tekshiriladi. */
  BACKUP_DIR: z.string().optional(),
});

const amoLiveSchema = z.object({
  AMO_MODE: z.literal('live'),
  AMO_SUBDOMAIN: z.string().regex(/^[a-z0-9-]+$/i, 'faqat subdomen, masalan: mycompany'),
  AMO_ACCESS_TOKEN: z.string(),
  AMO_CHANNEL_ID: z.uuid(),
  AMO_CHANNEL_SECRET: z.string(),
  AMO_CHANNEL_CODE: z.string(),
  AMO_CHANNEL_BOT_ID: z.uuid(),
});

const amoMockSchema = z.object({ AMO_MODE: z.literal('mock') });

const schema = baseSchema.and(
  z.discriminatedUnion('AMO_MODE', [amoMockSchema, amoLiveSchema], {
    error: 'mock yoki live',
  }),
);

export type AppConfig = z.infer<typeof schema>;

/** Nest'da config'ni inject qilish uchun token. */
export const APP_CONFIG = Symbol('APP_CONFIG');

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Xatoda faqat o'zgaruvchi nomi va sababi chiqadi, qiymati hech qachon. */
function fail(error: z.ZodError, env: Record<string, string>): never {
  const lines = error.issues.map((issue) => {
    const name = issue.path.join('.');
    return `  - ${name}: ${name in env ? issue.message : 'berilmagan'}`;
  });
  throw new ConfigError(`Config noto'g'ri:\n${lines.join('\n')}`);
}

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const values = withoutEmpty(env);
  const result = schema.safeParse(values);
  return result.success ? result.data : fail(result.error, values);
}

/** Migratsiyaga faqat baza manzili kerak. */
export function loadDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const values = withoutEmpty(env);
  const result = baseSchema.pick({ DATABASE_URL: true }).safeParse(values);
  return result.success ? result.data.DATABASE_URL : fail(result.error, values);
}
