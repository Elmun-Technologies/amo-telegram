import { Module } from '@nestjs/common';
import { TelegramModule } from '../telegram/telegram.module.js';
import { MonitorService } from './monitor.service.js';

@Module({ imports: [TelegramModule], providers: [MonitorService] })
export class AlertsModule {}
