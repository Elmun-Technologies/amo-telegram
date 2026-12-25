import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Hash uzunlikni tenglashtiradi: timingSafeEqual faqat teng uzunlikdagi buferlarni oladi. */
export function secretsEqual(received: string | undefined, expected: string): boolean {
  return received !== undefined && timingSafeEqual(digest(received), digest(expected));
}
