import type { Params } from 'nestjs-pino';
import type { AppConfig } from '../config/config.js';

/** Query va media tokeni logga tushmasin: ikkalasi ham faylga kirish huquqini beradi. */
export function safePath(url: string): string {
  const path = url.split('?', 1)[0] ?? '';
  return path.replace(/^\/media\/.+/, '/media/[yashirilgan]');
}

/** Sarlavha, body va IP yozilmaydi: ularda imzo, token yoki shaxsiy ma'lumot bo'lishi mumkin. */
export function loggerParams(config: Pick<AppConfig, 'LOG_LEVEL'>): Params {
  return {
    pinoHttp: {
      level: config.LOG_LEVEL,
      autoLogging: { ignore: (request) => safePath(request.url ?? '') === '/health' },
      serializers: {
        req: (request: { id: unknown; method: string; url: string }) => ({
          id: request.id,
          method: request.method,
          path: safePath(request.url),
        }),
        res: (response: { statusCode: number }) => ({ statusCode: response.statusCode }),
      },
    },
  };
}
