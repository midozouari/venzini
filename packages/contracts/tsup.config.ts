// CommonJS bundle of the contracts for Node consumers (the NestJS API, which is CommonJS).
// The web app, its mocks and the tests keep importing the TypeScript source through Vite/Vitest
// (package.json "exports": "require" -> dist, everything else -> src). Built before the API's build and
// typecheck, once at the start of pnpm dev:api, then continuously by scripts/watch.mjs (tsup in watch mode).
import { defineConfig } from 'tsup';

export default defineConfig((options) => ({
  entry: ['src/index.ts'],
  format: ['cjs'],
  dts: true,
  outDir: 'dist',
  // In watch mode the old files stay until the new ones overwrite them: deleting dist first would leave
  // the API's watcher without type declarations for the few seconds the DTS build takes.
  clean: !options.watch,
  target: 'node24',
  sourcemap: true,
  // zod stays a real dependency, so the API and the contracts share one Zod instance.
  external: ['zod'],
}));
