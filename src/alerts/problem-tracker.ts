export interface Problem {
  /** `{tekshiruv}:{nima}`: shu kalit bo'yicha takroriy xabar yuborilmaydi. */
  key: string;
  text: string;
  /** Kattalashsa, muammo kuchaygan: qayta xabar beriladi. */
  level?: number;
  /** Tuzalganda yuboriladigan matn. Berilmasa, jim yopiladi. */
  resolved?: string;
}

export interface Report {
  text: string;
  /** Xabar yetib borgandan keyin chaqiriladi: yetmasa, keyingi tekshiruvda takrorlanadi. */
  confirm: () => void;
}

const REMIND_MS = 24 * 60 * 60_000;
/** Soni o'sayotgan xatolar chatni to'ldirib yubormasin. */
const ESCALATE_MS = 30 * 60_000;

/** Har daqiqadagi tekshiruvdan faqat yangiligini ajratadi: paydo bo'ldi, kuchaydi, tuzaldi. */
export class ProblemTracker {
  private readonly known = new Map<string, { problem: Problem; at: number }>();

  /** @param failedChecks natijasi noma'lum tekshiruvlar: ularning muammosi tuzaldi deb bo'lmaydi */
  report(problems: Problem[], failedChecks: ReadonlySet<string>, now: number): Report | undefined {
    const current = new Set(problems.map(({ key }) => key));
    const news = problems.filter((problem) => this.isNews(problem, now));
    const gone = [...this.known.values()]
      .map(({ problem }) => problem)
      .filter(({ key }) => !current.has(key) && !failedChecks.has(key.split(':')[0]!));

    const lines = [
      ...news.map(({ text }) => `⚠️ ${text}`),
      ...gone.flatMap(({ resolved }) => (resolved ? [`✅ ${resolved}`] : [])),
    ];
    const confirm = (): void => {
      for (const problem of news) this.known.set(problem.key, { problem, at: now });
      for (const { key } of gone) this.known.delete(key);
    };
    if (lines.length > 0) return { text: lines.join('\n\n'), confirm };
    confirm();
    return undefined;
  }

  private isNews({ key, level = 0 }: Problem, now: number): boolean {
    const known = this.known.get(key);
    if (!known) return true;
    const age = now - known.at;
    return age >= REMIND_MS || (level > (known.problem.level ?? 0) && age >= ESCALATE_MS);
  }
}
