import { describe, expect, it } from 'vitest';
import { Encryption } from '../../src/crypto/encryption.js';
import { secretsEqual } from '../../src/crypto/secret.js';

const encryption = new Encryption('a1'.repeat(32));

describe('Encryption', () => {
  it("shifrlaydi va qaytarib o'qiydi", () => {
    const value = { text: "Assalomu alaykum 👋 o'zbekcha" };
    const encrypted = encryption.encryptJson(value);
    expect(encrypted.includes('Assalomu')).toBe(false);
    expect(encryption.decryptJson(encrypted)).toEqual(value);
  });

  it("bir xil matn har safar boshqacha shifrlanadi", () => {
    expect(encryption.encryptJson('a').equals(encryption.encryptJson('a'))).toBe(false);
  });

  it("o'zgartirilgan ma'lumot, boshqa kalit va noma'lum formatni rad etadi", () => {
    const encrypted = encryption.encryptJson('salom');
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => encryption.decryptJson(tampered)).toThrow();
    expect(() => new Encryption('b2'.repeat(32)).decryptJson(encrypted)).toThrow();
    expect(() => encryption.decryptJson(Buffer.from('oddiy matn'))).toThrow();
  });
});

describe('secretsEqual', () => {
  it('faqat aynan bir xil sirni qabul qiladi', () => {
    expect(secretsEqual('sir', 'sir')).toBe(true);
    expect(secretsEqual('sir2', 'sir')).toBe(false);
    expect(secretsEqual('', 'sir')).toBe(false);
    expect(secretsEqual(undefined, 'sir')).toBe(false);
  });
});
