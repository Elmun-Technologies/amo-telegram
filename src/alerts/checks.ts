import type { Problem } from './problem-tracker.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const WEBHOOK_ERROR_MS = 10 * MINUTE_MS;
const TOKEN_WARNING_DAYS = 14;
/** Backup kuniga bir marta olinadi, 2 soat zaxira. */
const BACKUP_MAX_AGE_MS = DAY_MS + 2 * 60 * MINUTE_MS;

export interface AccountState {
  id: number;
  label: string;
  /** Faol ulanish yo'q bo'lsa, null. */
  can_reply: boolean | null;
}

/** Kamida bir marta ulangan, ruxsat etilgan lichkalar. */
export function accountProblems(accounts: AccountState[]): Problem[] {
  return accounts.flatMap(({ id, label, can_reply }) => {
    if (can_reply) return [];
    if (can_reply === null) {
      const text = `«${label}» lichkasi botdan uzildi. Xabarlar amoCRM'ga tushmayapti. Telegram sozlamalarida botni qayta ulang.`;
      return [{ key: `accounts:${id}:off`, text, resolved: `«${label}» lichkasi qayta ulandi` }];
    }
    const text = `«${label}» lichkasida botning javob berish huquqi yo'q. amoCRM'dan javob ketmaydi.`;
    return [{ key: `accounts:${id}:right`, text }];
  });
}

export interface WebhookInfo {
  url: string;
  pending_update_count: number;
  last_error_date?: number | undefined;
  last_error_message?: string | undefined;
}

export function webhookProblems(info: WebhookInfo, expectedUrl: string, now: number): Problem[] {
  const resolved = 'Telegram webhook yana ishlayapti';
  if (info.url !== expectedUrl) {
    const text = "Telegram webhook o'rnatilmagan yoki boshqa manzilga qaragan. Buyruq: webhook set";
    return [{ key: 'webhook:url', text, resolved }];
  }
  const failedAt = (info.last_error_date ?? 0) * 1000;
  // Xato bo'lgan, lekin navbat bo'shagan bo'lsa, yangilanishlar yetib kelgan.
  if (info.pending_update_count === 0 || now - failedAt > WEBHOOK_ERROR_MS) return [];
  const text = `Telegram xabarlarni yetkaza olmayapti (${info.pending_update_count} ta kutmoqda): ${info.last_error_message ?? 'sababi berilmagan'}`;
  return [{ key: 'webhook:error', text, resolved }];
}

/** @returns token muddati (JWT `exp`). JWT bo'lmasa yoki muddati yozilmagan bo'lsa, undefined */
export function tokenExpiry(token: string): number | undefined {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as { exp?: unknown } | null;
    return typeof payload?.exp === 'number' ? payload.exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

export function tokenProblems(expiresAt: number | undefined, now: number): Problem[] {
  if (expiresAt === undefined) return [];
  const days = Math.ceil((expiresAt - now) / DAY_MS);
  if (days > TOKEN_WARNING_DAYS) return [];
  const state = days > 0 ? `${days} kundan keyin tugaydi` : 'tugagan';
  const text = `amoCRM tokenining muddati ${state}. Integratsiyadan yangisini olib, serverdagi .env ga yozing.`;
  return [{ key: 'token:expiry', text }];
}

/** @param newest oxirgi backup vaqti. Hali yo'q bo'lsa, servis ishga tushgan vaqtdan sanaladi */
export function backupProblems(newest: number | undefined, startedAt: number, now: number): Problem[] {
  if (now - (newest ?? startedAt) <= BACKUP_MAX_AGE_MS) return [];
  const text = "Oxirgi 26 soatda yangi backup olinmagan. Serverda `docker compose logs backup` va diskdagi bo'sh joyni tekshiring.";
  return [{ key: 'backup:stale', text, resolved: 'Backup yana olinyapti' }];
}

export function deadLetterProblems(queues: Array<{ queue: string; count: number }>): Problem[] {
  const total = queues.reduce((sum, { count }) => sum + count, 0);
  if (total === 0) return [];
  const list = queues.map(({ queue, count }) => `${queue}: ${count}`).join(', ');
  const text = `Oxirgi 24 soatda ${total} ta ish bajarilmay qoldi (${list}). Sababi: dead-letters list, qayta yuborish: dead-letters retry --all`;
  return [{ key: 'dead:letters', text, level: total }];
}

export function backlogProblems(count: number): Problem[] {
  if (count === 0) return [];
  const text = `${count} ta ish 10 daqiqadan beri bajarilmayapti. amoCRM yoki Telegram javob bermayotgan bo'lishi mumkin.`;
  return [{ key: 'backlog:late', text, level: count, resolved: 'Kechikkan ishlar qolmadi' }];
}

export function rejectedProblems(telegramUserIds: number[]): Problem[] {
  return telegramUserIds.map((id) => ({
    key: `rejected:${id}`,
    text: `Ruxsat etilmagan lichka botga ulandi, xabarlari olinmayapti: Telegram ID ${id}. Siznikimi? Unda ruxsat bering: account allow`,
  }));
}
