// The real Venzini for one test (P8-T4): the built pages in front of the built API, on the test's own copy of
// the database. Everything is removed after the test, also when it fails.
import type { PlanView } from '@venzini/contracts';
import { type Browser, expect, type Page, test as base } from '@playwright/test';
import { Apis } from './apis';
import { serve } from './web';

/** The password of every sample account in the test databases. */
export const PASSWORD = 'test-demo-password';
/** The delivery day of the sample data. */
export const DAY = '2026-11-03';

export interface Venzini {
  url: string;
  /** Files that only the web server of this test has, beside those of the build. */
  files: Map<string, Buffer>;
  /** Stops the API process, as a crash or an update would. */
  stopApi(): Promise<void>;
  startApi(): Promise<void>;
  /** As the owner of the database: to compare a page with it, or for a state no page can make. */
  sql(text: string): Promise<Record<string, unknown>[]>;
  /** The log of the API since the test began, one object per line. */
  logs(): Promise<Record<string, unknown>[]>;
}

export const test = base.extend<{ scenario: string; venzini: Venzini }, { apis: Apis }>({
  /** The sample data of the test: `test.use({ scenario: 'SC-06' })`. Add a new one to run.ts too. */
  scenario: ['SC-01', { option: true }],
  apis: [
    // eslint-disable-next-line no-empty-pattern -- Playwright asks for this form
    async ({}, use, info) => {
      const apis = new Apis(3100 + info.parallelIndex * 10);
      await use(apis);
      await apis.end();
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  venzini: [
    async ({ apis, scenario }, use, info) => {
      const api = await apis.take(scenario);
      const web = await serve(api.port);
      await use({
        url: web.url,
        files: web.own,
        stopApi: async () => void (await apis.ask(api.port, { do: 'stop' })),
        startApi: async () => void (await apis.ask(api.port, { do: 'start' })),
        sql: (text) => apis.ask(api.port, { do: 'sql', text }),
        logs: () => apis.ask(api.port, { do: 'logs' }),
      });
      // A failed test keeps what the API said about its own errors.
      if (info.status !== info.expectedStatus) {
        const errors = (await apis.ask(api.port, { do: 'logs' })).filter(
          (l) => l.level === 'error' || l.level === 'fatal',
        );
        await info.attach('api-errors', {
          body: JSON.stringify(errors, null, 1),
          contentType: 'text/plain',
        });
      }
      await web.close();
      await apis.close(api);
    },
    { timeout: 60_000 },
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

/** Waits for the end of the logout: an address opened in the same instant would cancel its request. */
export async function logout(page: Page) {
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByLabel('Login')).toBeVisible();
}

/** Another person, with their own browser window and session. */
export async function someoneElse(browser: Browser, venzini: Venzini, who: string) {
  const page = await (await browser.newContext({ baseURL: venzini.url })).newPage();
  await stubTiles(page);
  await enter(page, who);
  return page;
}

/** One entry of the menu. */
export const menu = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true });

/** The next answer of the API to a request whose address holds `part`, for a test that compares the page with it. */
export async function answerTo<T>(page: Page, part: string, act: () => Promise<unknown>) {
  const [res] = await Promise.all([page.waitForResponse((r) => r.url().includes(part)), act()]);
  return (await res.json()) as T;
}

/** A request of the logged-in user beside the page, with the header the pages send. */
export const call = (page: Page, method: string, path: string, data?: object) =>
  page.request.fetch(`/api/v1${path}`, {
    method,
    data,
    headers: { 'X-Requested-With': 'venzini' },
  });

/** The plan of the day, made by the logged-in manager: for a test about what comes after it. */
export async function madePlan(page: Page): Promise<PlanView> {
  const res = await call(page, 'POST', '/plans', { delivery_day: DAY });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()) as PlanView;
}

/** The plan of the day as the API gives it now. */
export async function planNow(page: Page): Promise<PlanView> {
  return (await (await call(page, 'GET', `/plans?day=${DAY}`)).json()) as PlanView;
}

/** Loaded, and at the end of every fade and slide: colors and places are the real ones. */
export async function still(page: Page) {
  await expect(page.locator('.animate-pulse')).toHaveCount(0);
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  );
}
