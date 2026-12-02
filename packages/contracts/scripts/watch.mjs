// Rebuilds the CommonJS bundle on every change (pnpm dev:api), using tsup.config.ts in watch mode.
// Ctrl+C ends it with exit code 0: without a handler, Windows stops the process with 0xC000013A and
// pnpm reports the whole dev:api run as failed.
import { build } from 'tsup';

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));

await build({ watch: true });
