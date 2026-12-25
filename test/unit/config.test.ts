import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, loadDatabaseUrl } from '../../src/config/config.js';
import { liveAmoEnv, validEnv } from '../helpers/env.js';

const errorOf = (env: NodeJS.ProcessEnv): string => {
  try {
    loadConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as Error).message;
  }
  throw new Error('config qabul qilindi, xato kutilgan edi');
};

describe('loadConfig', () => {
  it("to'g'ri mock config'ni qabul qiladi va standart qiymatlarni qo'yadi", () => {
    const { PORT: _port, ...env } = validEnv();
    const config = loadConfig(env);
    expect(config).toMatchObject({ AMO_MODE: 'mock', PORT: 3000, DATA_RETENTION_DAYS: 30 });
  });

  it("live config'ni qabul qiladi", () => {
    expect(loadConfig({ ...validEnv(), ...liveAmoEnv() }).AMO_MODE).toBe('live');
  });

  it("bo'sh qatorni berilmagan deb hisoblaydi", () => {
    expect(loadConfig({ ...validEnv(), PORT: '', LOG_LEVEL: ' ' })).toMatchObject({
      PORT: 3000,
      LOG_LEVEL: 'info',
    });
    expect(errorOf({ ...validEnv(), ALERT_CHAT_ID: '' })).toContain('ALERT_CHAT_ID: berilmagan');
  });

  it("live rejimda har bir AMO_* majburiy", () => {
    for (const name of Object.keys(liveAmoEnv()).filter((key) => key !== 'AMO_MODE')) {
      expect(errorOf({ ...validEnv(), ...liveAmoEnv(), [name]: '' })).toContain(name);
    }
  });

  it("AMO_MODE noto'g'ri yoki berilmagan bo'lsa rad etadi", () => {
    expect(errorOf({ ...validEnv(), AMO_MODE: 'prod' })).toContain('AMO_MODE');
    expect(errorOf({ ...validEnv(), AMO_MODE: '' })).toContain('AMO_MODE');
  });

  it.each([
    ['DATABASE_URL', 'mysql://localhost/x'],
    ['PUBLIC_BASE_URL', 'http://example.com'],
    ['DATA_ENCRYPTION_KEY', 'z'.repeat(64)],
    ['TELEGRAM_BOT_TOKEN', 'token-emas'],
    ['TELEGRAM_WEBHOOK_SECRET', `${'a'.repeat(40)}!`],
    ['MEDIA_URL_SECRET', 'qisqa'],
    ['ALERT_CHAT_ID', 'chat'],
  ])("%s noto'g'ri bo'lsa rad etadi, qiymatni ko'rsatmaydi", (name, value) => {
    const message = errorOf({ ...validEnv(), [name]: value });
    expect(message).toContain(name);
    expect(message).not.toContain(value);
  });

  it('hamma xatoni birdan ko\'rsatadi', () => {
    const message = errorOf({ AMO_MODE: 'mock' });
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('TELEGRAM_BOT_TOKEN');
  });
});

describe('loadDatabaseUrl', () => {
  it('faqat baza manzilini talab qiladi', () => {
    expect(loadDatabaseUrl({ DATABASE_URL: 'postgres://u:p@h/db' })).toBe('postgres://u:p@h/db');
    expect(() => loadDatabaseUrl({})).toThrow(ConfigError);
  });
});
