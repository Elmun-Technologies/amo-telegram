import { describe, expect, it } from 'vitest';
import { safePath } from '../../src/logging/logging.js';

describe('safePath', () => {
  it('query va media tokenini yashiradi', () => {
    expect(safePath('/health?x=1')).toBe('/health');
    expect(safePath('/media/imzoli-token/fayl.jpg?sig=abc')).toBe('/media/[yashirilgan]');
    expect(safePath('/webhooks/telegram')).toBe('/webhooks/telegram');
  });
});
