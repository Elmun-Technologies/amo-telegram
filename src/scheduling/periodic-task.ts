/** Vazifani davriy bajaradi. Keyingisi oldingisi tugagach boshlanadi, ustma-ust tushmaydi. */
export class PeriodicTask {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private stopping = false;

  constructor(
    private readonly task: () => Promise<void>,
    private readonly intervalMs: number,
    private readonly onError: (error: unknown) => void,
  ) {}

  get stopped(): boolean {
    return this.stopping;
  }

  start(delayMs = 0): void {
    if (delayMs > 0) this.timer = setTimeout(() => this.start(), delayMs);
    else this.running = this.run();
  }

  /** Bajarilayotgan vazifa tugashini kutadi. */
  async stop(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.timer);
    await this.running;
  }

  private async run(): Promise<void> {
    try {
      await this.task();
    } catch (error) {
      this.onError(error);
    }
    if (!this.stopping) this.start(this.intervalMs);
  }
}
