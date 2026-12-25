import { createHmac } from 'node:crypto';
import { secretsEqual } from '../crypto/secret.js';

const LIFETIME_SECONDS = 24 * 60 * 60;

/** Faylga muddati cheklangan imzoli havola: `/media/{xabar ID}.{muddat}.{imzo}`. */
export class MediaLinks {
  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
  ) {}

  create(messageId: number, now = Date.now()): string {
    const claim = `${messageId}.${Math.floor(now / 1000) + LIFETIME_SECONDS}`;
    return `${this.baseUrl}/media/${claim}.${this.sign(claim)}`;
  }

  /** @returns xabar ID'si. Imzo noto'g'ri yoki muddat tugagan bo'lsa, undefined */
  verify(token: string, now = Date.now()): number | undefined {
    const match = /^((\d{1,15})\.(\d{1,12}))\.([\w-]{43})$/.exec(token);
    if (!match || !secretsEqual(match[4], this.sign(match[1]!))) return undefined;
    return Number(match[3]) * 1000 > now ? Number(match[2]) : undefined;
  }

  private sign(claim: string): string {
    return createHmac('sha256', this.secret).update(claim).digest('base64url');
  }
}
