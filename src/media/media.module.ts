import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { TelegramModule } from '../telegram/telegram.module.js';
import { AmoFiles } from './amo-files.js';
import { MediaController } from './media.controller.js';
import { MediaLinks } from './media-links.js';

@Module({
  imports: [TelegramModule],
  controllers: [MediaController],
  providers: [
    {
      provide: MediaLinks,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new MediaLinks(config.PUBLIC_BASE_URL, config.MEDIA_URL_SECRET),
    },
    { provide: AmoFiles, useFactory: () => new AmoFiles() },
  ],
  exports: [MediaLinks, AmoFiles],
})
export class MediaModule {}
