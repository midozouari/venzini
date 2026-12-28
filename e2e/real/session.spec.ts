// The session on the real API (FR-01 to FR-03, NFR-22): what a reload, a logout, an expiry and a stopped API
// do to the page.
import { rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, fillLogin, login, menu, test } from './fixtures';

test.use({ file: 'session' });

test('a reload keeps the session, the page and the delivery day', async ({ page, context }) => {
  await login(page, 'sara.m');
  await expect(page).toHaveURL(/\/network$/);
  await expect(page.getByText('MVP prototype')).toHaveCount(0);
  await menu(page, 'Resources').click();
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page.getByRole('banner')).toContainText('04 Nov 2026');

  await page.reload();
  await expect(page).toHaveURL(/\/resources$/);
  await expect(page.getByRole('banner')).toContainText('04 Nov 2026');
  await expect(page.getByRole('banner')).toContainText('Sara M.');
  // The session cookie is out of reach of any script.
  const cookies = await context.cookies();
  expect(cookies.map((c) => [c.name, c.httpOnly, c.secure, c.sameSite])).toEqual([
    ['vz_session', true, true, 'Strict'],
  ]);
  expect(await page.evaluate(() => document.cookie)).toBe('');
});

test('an old service worker of the demo is removed at the start', async ({ page }) => {
  // The same address may have served the demo before: its worker would go on answering for the API.
  const worker = fileURLToPath(
    new URL('../../apps/web/dist/mockServiceWorker.js', import.meta.url),
  );
  await page.route('**/blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>blank</title>' }),
  );
  await page.goto('/blank');
  await writeFile(worker, 'self.skipWaiting();');
  try {
    await page.evaluate(() => navigator.serviceWorker.register('/mockServiceWorker.js'));
  } finally {
    await rm(worker);
  }
  const workers = () =>
    page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
  expect(await workers()).toBe(1);
  await page.goto('/login');
  // The page loads once more, so that nothing goes through the old worker.
  await expect(async () => expect(await workers()).toBe(0)).toPass();
  await expect(page.getByLabel('Login')).toBeVisible();
});

test('after a logout, the back button shows nothing', async ({ page }) => {
  await login(page, 'sara.m');
  await menu(page, 'Resources').click();
  await expect(page.getByRole('region', { name: 'Tankers' })).toBeVisible();
  await menu(page, 'Decision history').click();
  await expect(page).toHaveURL(/\/history/);
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);

  for (let i = 0; i < 2; i++) {
    await page.goBack();
    await expect(page.getByLabel('Login')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Tankers' })).toHaveCount(0);
    // The user chose to leave: nothing says that a session expired.
    await expect(page.getByText(/expired/)).toHaveCount(0);
  }
});

test('an expired session leads to the login page, which says why, and back to the page', async ({
  page,
  venzini,
}) => {
  await login(page, 'sara.m');
  await expect(page.getByRole('list', { name: 'Stockout alerts' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await venzini.sql(`UPDATE session SET last_seen_at = now() - interval '31 minutes'`);
  await menu(page, 'Resources').click();
  const reason = page.getByText('Your session has expired. Please log in again.');
  await expect(reason).toBeVisible();
  await page.reload();
  await expect(reason).toBeVisible();
  await fillLogin(page, 'sara.m');
  await expect(page).toHaveURL(/\/resources$/);
  await expect(page.getByRole('region', { name: 'Tankers' })).toBeVisible();

  // The same when the browser is opened again on a page, after the session ended.
  await venzini.sql(`UPDATE session SET last_seen_at = now() - interval '31 minutes'`);
  await page.reload();
  await expect(reason).toBeVisible();
});

test('two tabs: logging out in one ends the other', async ({ page, context }) => {
  await login(page, 'sara.m');
  await expect(page).toHaveURL(/\/network$/);
  const other = await context.newPage();
  await other.goto('/resources');
  await expect(other.getByRole('region', { name: 'Tankers' })).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(other.getByLabel('Login')).toBeVisible();
});

test('a stopped API: the page says it, keeps what it shows, and comes back', async ({
  page,
  venzini,
}) => {
  await venzini.stopApi();
  try {
    await login(page, 'karim.b');
    await expect(page.getByRole('alert')).toHaveText(
      'Venzini could not be reached. Please try again.',
    );
    await expect(page.getByLabel('Login')).toHaveValue('karim.b');
    await venzini.startApi();
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('region', { name: 'Tankers' })).toBeVisible();

    await venzini.stopApi();
    await page.reload();
    // Without any answer there is no page to show, but never a white one.
    await expect(page.getByRole('heading', { name: 'Venzini could not be opened' })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText(
      'Venzini could not be reached. Please try again.',
    );
  } finally {
    await venzini.startApi();
  }
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'Tankers' })).toBeVisible();
});
