import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { Encryption } from './encryption.js';

@Global()
@Module({
  providers: [
    {
      provide: Encryption,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => new Encryption(config.DATA_ENCRYPTION_KEY),
    },
  ],
  exports: [Encryption],
})
export class CryptoModule {}
