// Every page when the API refuses or fails (P8-T2): it says so in words, offers "Try again" and recovers. The
// answers are played by the test in front of the real API, because no page can ask for a 500.
import type { Page } from '@playwright/test';
import { expect, login, test } from './fixtures';

test.use({ file: 'failures' });

const ANSWERS = [
  { status: 429, code: 'ERR-API-02', message: 'Too many requests. Please wait a moment.' },
  {
    status: 500,
    code: 'ERR-SYS-01',
    message: 'Something went wrong on our side. Please try again.',
  },
];
const PAGES = {
  'sara.m': [
    '/network',
    '/forecast',
    '/forecast/totals',
    '/resources',
    '/resources/trips',
    '/planner',
    '/approvals',
    '/history',
    '/admin/stations',
  ],
  'nadia.a': ['/admin/users'],
  'karim.b': ['/resources/warehouse-forecast'],
};

/** Every read answers with an error, except the session itself. */
const DATA = /\/api\/v1\/(?!me$|auth)/;
const refuse = (page: Page, a: (typeof ANSWERS)[number]) =>
  page.route(DATA, (route) =>
    route.fulfill({
      status: a.status,
      headers: { 'X-Correlation-Id': '00000000-0000-4000-8000-000000000001' },
      json: {
        error: {
          code: a.code,
          message: a.message,
          correlation_id: '00000000-0000-4000-8000-000000000001',
        },
      },
    }),
  );

for (const [who, paths] of Object.entries(PAGES))
  test(`${who}: 429, 500, an unreachable API: a sentence and "Try again" on every page`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page, who);
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    for (const path of paths) {
      for (const answer of ANSWERS) {
        await refuse(page, answer);
        await page.goto(path);
        await expect(
          page.getByText(answer.message).first(),
          `${path} ${answer.status}`,
        ).toBeVisible();
        await expect(page.locator('.animate-pulse')).toHaveCount(0);
        await page.unroute(DATA);
      }
      await page.route(DATA, (route) => route.abort());
      await page.reload();
      await expect(
        page.getByText('Venzini could not be reached. Please try again.').first(),
        path,
      ).toBeVisible();
      await page.unroute(DATA);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByRole('button', { name: 'Try again' }), path).toHaveCount(0);
      await expect(page.getByText(/could not be/), path).toHaveCount(0);
    }
  });

test('a slow answer: the page says that it is waiting, then shows the data', async ({ page }) => {
  await page.route('**/api/v1/network?**', async (route) => {
    await new Promise((done) => setTimeout(done, 7_000));
    await route.continue();
  });
  await login(page, 'sara.m');
  const waiting = page.getByText('Still waiting for an answer from Venzini…');
  await expect(waiting).toBeVisible();
  await expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible();
  await expect(waiting).toHaveCount(0);
});

test('loading again fails: the page keeps its data and says that it may be old', async ({
  page,
}) => {
  await page.clock.install();
  await login(page, 'sara.m');
  await expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible();
  await page.getByRole('link', { name: 'Decision history' }).click();
  await expect(page.getByRole('region', { name: 'Decisions' })).toBeVisible();
  await page.clock.runFor(40_000); // the data of the network page is old enough to be read again
  await refuse(page, ANSWERS[1]!);
  await page.getByRole('link', { name: 'Network', exact: true }).click();
  await expect(page.getByText(/This page may be out of date\./)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible();
  await page.unroute(DATA);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText(/This page may be out of date\./)).toHaveCount(0);
});
