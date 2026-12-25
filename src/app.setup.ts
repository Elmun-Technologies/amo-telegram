import type { NestExpressApplication } from '@nestjs/platform-express';

/** main.ts va testlar bir xil sozlama bilan ishlasin. */
export function setupApp(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: '1mb' });
  app.disable('x-powered-by');
  app.enableShutdownHooks();
}
