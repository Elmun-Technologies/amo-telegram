import { ConfigError } from '../config/config.js';

/** CLI xatosida stack emas, tushunarli matn chiqadi. */
export function run(main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    const expected = error instanceof ConfigError || error instanceof UsageError;
    console.error(expected ? error.message : error);
    process.exitCode = 1;
  });
}

export class UsageError extends Error {}
