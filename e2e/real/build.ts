import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** Builds what the tests run: the API and the real pages. E2E_SKIP_BUILD=1 keeps the last builds. */
export default function build() {
  if (process.env.E2E_SKIP_BUILD) return;
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  for (const app of ['@venzini/api', '@venzini/web'])
    execSync(`pnpm --filter ${app} build`, { cwd, stdio: ['ignore', 'ignore', 'inherit'] });
}
