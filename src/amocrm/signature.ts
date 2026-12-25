import { createHash, createHmac } from 'node:crypto';
import { secretsEqual } from '../crypto/secret.js';

const CONTENT_TYPE = 'application/json';

export interface RequestToSign {
  method: string;
  /** GET parametrlari bo'lsa ham beriladi, imzoga ular kirmaydi. */
  path: string;
  body: string;
  date: string;
}

/** RFC 2822. amoCRM namunasidagi kabi "+0000" bilan, JS beradigan "GMT" emas. */
export const formatDate = (date: Date): string => date.toUTCString().replace('GMT', '+0000');

/**
 * Chat API so'rovi sarlavhalari. Imzo 15 daqiqa amal qiladi, shuning uchun har urinishda
 * qaytadan hisoblanadi.
 */
export function signRequest(secret: string, request: RequestToSign): Record<string, string> {
  const md5 = createHash('md5').update(request.body).digest('hex');
  const path = request.path.split('?', 1)[0];
  const payload = [request.method, md5, CONTENT_TYPE, request.date, path].join('\n');
  return {
    Date: request.date,
    'Content-Type': CONTENT_TYPE,
    'Content-MD5': md5,
    'X-Signature': createHmac('sha1', secret).update(payload).digest('hex'),
  };
}

/** Webhook imzosi faqat xom body'dan hisoblanadi: qayta yig'ilgan JSON mos kelmaydi. */
export function isHookSigned(
  secret: string,
  rawBody: Buffer,
  signature: string | undefined,
): boolean {
  const expected = createHmac('sha1', secret).update(rawBody).digest('hex');
  return secretsEqual(signature?.toLowerCase(), expected);
}
