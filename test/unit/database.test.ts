import { describe, expect, it } from 'vitest';
import { parseBigint } from '../../src/database/database.js';

describe('parseBigint', () => {
  it("52 bitli Telegram ID'ni aniq o'qiydi", () => {
    expect(parseBigint(String(2 ** 52 - 1))).toBe(2 ** 52 - 1);
  });

  it("xavfsiz chegaradan tashqarini jim yaxlitlamaydi", () => {
    expect(() => parseBigint('9007199254740993')).toThrow(RangeError);
  });
});
