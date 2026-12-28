// The real Venzini for one test file: the built pages (vite preview) in front of the built API, on its own
// database schema (apps/api/test/browser/server.ts).
import { type ChildProcess, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type Page } from '@playwright/test';

/** The password of every sample account in the test databases. */
export const PASSWORD = 'test-demo-password';

export interface Venzini {
  url: string;
  /** Stops the API process, as a crash or an update would. */
  stopApi(): Promise<void>;
  startApi(): Promise<void>;
  /** As the owner of the database, for a state no page can make. */
  sql(text: string): Promise<Record<string, unknown>[]>;
}

const folder = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

async function answers(url: string): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`${url} does not answer.`);
}

const ended = (child: ChildProcess) =>
  child.exitCode === null ? new Promise((done) => child.once('exit', done)) : undefined;

export const test = base.extend<object, { file: string; scenario: string; venzini: Venzini }>({
  /** Set once per test file: another value gives another worker, so another API and database. */
  file: ['', { scope: 'worker', option: true }],
  scenario: ['SC-01', { scope: 'worker', option: true }],
  venzini: [
    async ({ file, scenario }, use, info) => {
      if (!file) throw new Error('test.use({ file: … }) is missing at the top of the test file.');
      const apiPort = 3100 + info.parallelIndex;
      const webPort = 4200 + info.parallelIndex;
      const api = spawn(
        process.execPath,
        ['node_modules/tsx/dist/cli.mjs', 'test/browser/server.ts', String(apiPort), scenario],
        { cwd: folder('apps/api'), stdio: ['pipe', 'pipe', 'inherit'] },
      );
      const lines = createInterface({ input: api.stdout })[Symbol.asyncIterator]();
      const next = async () => {
        const line = await lines.next();
        if (line.done) throw new Error('The API of the tests has stopped.');
        const reply = JSON.parse(line.value) as { ok: boolean; error?: string; rows?: unknown };
        if (!reply.ok) throw new Error(reply.error);
        return reply.rows as Record<string, unknown>[];
      };
      const ask = (command: object) => {
        api.stdin.write(`${JSON.stringify(command)}\n`);
        return next();
      };
      // Vite allows one preview per project unless told otherwise; each worker here has its own port.
      const web = spawn(
        process.execPath,
        [
          'node_modules/vite/bin/vite.js',
          'preview',
          '--bypass-lock',
          '--port',
          String(webPort),
          '--strictPort',
        ],
        {
          cwd: folder('apps/web'),
          // Its warnings and errors belong in the test output; its address does not.
          stdio: ['ignore', 'ignore', 'inherit'],
          env: { ...process.env, API_PROXY_TARGET: `http://localhost:${apiPort}` },
        },
      );
      const url = `http://localhost:${webPort}`;
      try {
        await Promise.all([next(), answers(url)]);
        await use({
          url,
          stopApi: async () => void (await ask({ do: 'stop' })),
          startApi: async () => void (await ask({ do: 'start' })),
          sql: (text) => ask({ do: 'sql', text }),
        });
      } finally {
        web.kill();
        api.stdin.end();
        await Promise.all([ended(web), ended(api)]);
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],
  baseURL: async ({ venzini }, use) => use(venzini.url),
  page: async ({ page }, use) => {
    await stubTiles(page);
    await use(page);
  },
});

export { expect };

/** One light pixel, stretched by the map. */
const TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

/** Map tiles from the test itself: no request leaves the computer. */
export async function stubTiles(page: Page) {
  await page.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: TILE }),
  );
}

export async function login(page: Page, who: string, password = PASSWORD) {
  await page.goto('/login');
  await fillLogin(page, who, password);
}

/** On the login page already shown. */
export async function fillLogin(page: Page, who: string, password = PASSWORD) {
  await page.getByLabel('Login').fill(who);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

/** Logged in, with the first page open: for a test that then types an address. */
export async function enter(page: Page, who: string) {
  await login(page, who);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

/** One entry of the menu. */
export const menu = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });

/** The next answer of the API to a request whose address holds `part`, for a test that compares the page with it. */
export async function answerTo<T>(page: Page, part: string, act: () => Promise<unknown>) {
  const [res] = await Promise.all([page.waitForResponse((r) => r.url().includes(part)), act()]);
  return (await res.json()) as T;
}
