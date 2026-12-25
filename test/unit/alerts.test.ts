import { describe, expect, it } from 'vitest';
import {
  accountProblems,
  backupProblems,
  deadLetterProblems,
  tokenExpiry,
  tokenProblems,
  webhookProblems,
} from '../../src/alerts/checks.js';
import { type Problem, ProblemTracker } from '../../src/alerts/problem-tracker.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = 1_780_000_000_000;

describe('ogohlantirish: faqat yangiligi yuboriladi', () => {
  const off: Problem = { key: 'accounts:1:off', text: 'uzildi', resolved: 'ulandi' };
  const none = new Set<string>();
  /** Tekshiradi va xabar yetib bordi deb belgilaydi. */
  const run = (tracker: ProblemTracker, problems: Problem[], now = NOW, failed = none) => {
    const report = tracker.report(problems, failed, now);
    report?.confirm();
    return report?.text;
  };

  it("bir marta yoziladi, bir kundan keyin eslatiladi, tuzalgani ham aytiladi", () => {
    const tracker = new ProblemTracker();
    expect(run(tracker, [off])).toBe('⚠️ uzildi');
    expect(run(tracker, [off], NOW + MINUTE)).toBeUndefined();
    expect(run(tracker, [off], NOW + DAY)).toBe('⚠️ uzildi');
    expect(run(tracker, [], NOW + DAY + MINUTE)).toBe('✅ ulandi');
    expect(run(tracker, [off], NOW + DAY + 2 * MINUTE)).toBe('⚠️ uzildi');
  });

  it('chatga yetmagan xabar keyingi tekshiruvda takrorlanadi', () => {
    const tracker = new ProblemTracker();
    expect(tracker.report([off], none, NOW)?.text).toBe('⚠️ uzildi');
    expect(run(tracker, [off], NOW + MINUTE)).toBe('⚠️ uzildi');
  });

  it("tekshirib bo'lmagan narsa tuzaldi deb aytilmaydi", () => {
    const tracker = new ProblemTracker();
    run(tracker, [off]);
    expect(run(tracker, [], NOW + MINUTE, new Set(['accounts']))).toBeUndefined();
    expect(run(tracker, [], NOW + 2 * MINUTE)).toBe('✅ ulandi');
  });

  it("soni o'ssa qayta yoziladi, lekin 30 daqiqada bir martadan ko'p emas", () => {
    const tracker = new ProblemTracker();
    const dead = (level: number): Problem => ({ key: 'dead:letters', text: `${level} ta`, level });
    expect(run(tracker, [dead(1)])).toBe('⚠️ 1 ta');
    expect(run(tracker, [dead(9)], NOW + 10 * MINUTE)).toBeUndefined();
    expect(run(tracker, [dead(9)], NOW + 30 * MINUTE)).toBe('⚠️ 9 ta');
    expect(run(tracker, [dead(9)], NOW + 90 * MINUTE)).toBeUndefined();
    expect(run(tracker, [], NOW + 95 * MINUTE)).toBeUndefined();
  });
});

describe('tekshiruvlar', () => {
  it('lichka: uzilgan va huquqsiz holat alohida muammo', () => {
    const states = [true, false, null].map((can_reply, id) => ({ id, label: 'Sotuv', can_reply }));
    expect(accountProblems(states).map(({ key }) => key)).toEqual([
      'accounts:1:right',
      'accounts:2:off',
    ]);
  });

  it("webhook: boshqa manzil yoki yangi xato, eski va o'tib ketgan xato emas", () => {
    const url = 'https://crm.example.com/webhooks/telegram';
    const failed = (minutesAgo: number, pending_update_count: number) =>
      webhookProblems(
        { url, pending_update_count, last_error_date: (NOW - minutesAgo * MINUTE) / 1000 },
        url,
        NOW,
      ).length;
    expect(webhookProblems({ url: '', pending_update_count: 0 }, url, NOW)).toHaveLength(1);
    expect(webhookProblems({ url, pending_update_count: 5 }, url, NOW)).toEqual([]);
    expect([failed(1, 3), failed(1, 0), failed(11, 3)]).toEqual([1, 0, 0]);
  });

  it('token muddati JWT ichidan olinadi, 14 kun qolganda aytiladi', () => {
    const jwt = (payload: unknown) =>
      `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
    expect(tokenExpiry(jwt({ exp: NOW / 1000 }))).toBe(NOW);
    expect(['oddiy-token', jwt({}), jwt(null), ''].map(tokenExpiry)).toEqual(Array(4).fill(undefined));
    expect(tokenProblems(undefined, NOW)).toEqual([]);
    expect(tokenProblems(NOW + 15 * DAY, NOW)).toEqual([]);
    expect(tokenProblems(NOW + 14 * DAY, NOW)[0]?.text).toContain('14 kundan keyin');
    expect(tokenProblems(NOW - DAY, NOW)[0]?.text).toContain('tugagan');
  });

  it("backup: 26 soatdan eski yoki umuman yo'q", () => {
    const hoursAgo = (hours: number) => NOW - hours * 60 * MINUTE;
    expect(backupProblems(hoursAgo(25), 0, NOW)).toEqual([]);
    expect(backupProblems(hoursAgo(27), hoursAgo(1), NOW)).toHaveLength(1);
    expect(backupProblems(undefined, hoursAgo(1), NOW)).toEqual([]);
    expect(backupProblems(undefined, hoursAgo(27), NOW)).toHaveLength(1);
  });

  it('bajarilmay qolgan ishlar yig\'indisi', () => {
    const [problem] = deadLetterProblems([
      { queue: 'a', count: 2 },
      { queue: 'b', count: 1 },
    ]);
    expect(problem).toMatchObject({ level: 3, text: expect.stringContaining('a: 2, b: 1') });
    expect(deadLetterProblems([])).toEqual([]);
  });
});
