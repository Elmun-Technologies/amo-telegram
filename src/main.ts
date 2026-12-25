import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { setupApp } from './app.setup.js';
import { ConfigError, loadConfig } from './config/config.js';

async function bootstrap(): Promise<void> {
  const config = loadConfig(process.env);
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config), {
    bufferLogs: true,
    // amoCRM webhook imzosi xom body'dan hisoblanadi.
    rawBody: true,
  });
  const logger = app.get(Logger);
  app.useLogger(logger);
  setupApp(app);
  await app.listen(config.PORT);
  if (config.AMO_MODE === 'mock') {
    logger.warn("AMO_MODE=mock: amoCRM'ga hech narsa yuborilmaydi");
  }
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof ConfigError ? error.message : error);
  process.exit(1);
});
