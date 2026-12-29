import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
/** The sample data the tests ask for. */
const SCENARIOS = ['SC-01', 'SC-02', 'SC-03', 'SC-06', 'SC-07'];

/** Makes the ready-made databases, or removes every database of the tests when no scenario is given. */
const databases = (...scenarios: string[]) =>
  execFileSync(
    process.execPath,
    ['node_modules/tsx/dist/cli.mjs', 'test/browser/prepare.ts', ...scenarios],
    { cwd: `${root}apps/api`, stdio: 'inherit' },
  );

/**
 * Before the run: builds the API and the real pages (E2E_SKIP_BUILD=1 keeps the last builds) and makes the
 * databases. The function it returns runs at the end, also after failed tests.
 */
export default function start() {
  if (!process.env.E2E_SKIP_BUILD)
    for (const app of ['@venzini/api', '@venzini/web'])
      execSync(`pnpm --filter ${app} build`, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  databases(...SCENARIOS);
  return () => databases();
}
