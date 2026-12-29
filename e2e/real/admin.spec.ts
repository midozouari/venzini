// UI-08 Administration on the real API: UC-09 users, UC-11 stations (FR-05, FR-06, BR-13, BR-15).
import type { Page } from '@playwright/test';
import { expect, fillLogin, login, menu, test } from './fixtures';

const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text });

test('users: create, change, new password, deactivate, reactivate', async ({
  page,
  browser,
  venzini,
}) => {
  await login(page, 'nadia.a');
  await page.getByRole('button', { name: 'New user' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Full name').fill('Test Dispatcher');
  await dialog.getByLabel('Login').fill('KARIM.B');
  await dialog.getByLabel('Initial password').fill('short');
  await dialog.getByRole('button', { name: 'Create user' }).click();
  await expect(dialog.getByText('Password: must be at least 10 characters')).toBeVisible();
  await dialog.getByLabel('Initial password').fill('new-account-password');
  await dialog.getByRole('button', { name: 'Create user' }).click();
  await expect(dialog.getByText('This login already exists.')).toBeVisible();

  // The API stops: the message says so, and nothing typed is lost.
  await venzini.stopApi();
  await dialog.getByLabel('Login').fill('test.d');
  await dialog.getByRole('button', { name: 'Create user' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Venzini could not be reached. Please try again.',
  );
  await expect(dialog.getByLabel('Full name')).toHaveValue('Test Dispatcher');
  await venzini.startApi();
  await dialog.getByRole('button', { name: 'Create user' }).dblclick();
  await expect(page.getByText('Test Dispatcher can now log in as test.d.')).toBeVisible();
  await page.reload();
  await expect(row(page, 'Test Dispatcher')).toContainText('test.d');
  expect(
    await venzini.sql(`SELECT count(*)::int AS n FROM app_user WHERE login = 'test.d'`),
  ).toEqual([{ n: 1 }]);

  // The new user logs in; a new password ends that session.
  const theirs = await (await browser.newContext({ baseURL: venzini.url })).newPage();
  await login(theirs, 'test.d', 'new-account-password');
  await expect(theirs.getByRole('region', { name: 'Tankers' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Test Dispatcher' }).click();
  await dialog.getByLabel('Full name').fill('Test Renamed');
  await dialog.getByLabel('New password (optional)').fill('another-account-password');
  await expect(dialog.getByText("A new password ends this user's current session.")).toBeVisible();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes to Test Renamed saved.')).toBeVisible();
  await page.reload();
  await expect(row(page, 'test.d')).toContainText('Test Renamed');
  await menu(theirs, 'Resources').click();
  await theirs.getByRole('button', { name: 'Next day' }).click();
  await expect(theirs.getByText('Your session has expired. Please log in again.')).toBeVisible();

  await page.getByRole('button', { name: 'Deactivate Test Renamed' }).click();
  await dialog.getByRole('button', { name: 'Deactivate' }).click();
  await expect(row(page, 'Test Renamed')).toContainText('Inactive');
  await page.reload();
  await expect(row(page, 'Test Renamed')).toContainText('Inactive');
  await fillLogin(theirs, 'test.d', 'another-account-password');
  await expect(theirs.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Reactivate Test Renamed' }).click();
  await expect(page.getByText('Test Renamed is active again and can log in.')).toBeVisible();
  await page.reload();
  await expect(row(page, 'Test Renamed')).toContainText('Active');
  await fillLogin(theirs, 'test.d', 'another-account-password');
  await expect(theirs.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await theirs.context().close();

  // The last administrator can be neither deactivated nor given another role (ERR-VAL-07).
  await page.getByRole('button', { name: 'Deactivate Nadia A.' }).click();
  await dialog.getByRole('button', { name: 'Deactivate' }).click();
  await expect(dialog.getByRole('alert')).toContainText("can't");
  await dialog.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Edit Nadia A.' }).click();
  await dialog.getByLabel('Role').selectOption({ label: 'Dispatcher' });
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog.getByText(/can't/)).toBeVisible();
});

test('stations: create, change, deactivate, reactivate; a reload keeps them', async ({ page }) => {
  await login(page, 'sara.m');
  await menu(page, 'Stations').click();
  await page.getByRole('button', { name: 'New station' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Station ID').fill('st001');
  await dialog.getByLabel('Name').fill('Test Corner');
  await dialog.getByLabel('Region').selectOption({ index: 1 });
  await dialog.getByLabel('Latitude').fill('36.8');
  await dialog.getByLabel('Longitude').fill('10.1');
  await dialog.getByLabel('Fuel type').selectOption({ label: 'Diesel' });
  await dialog.getByLabel('Capacity (L)').fill('20000');
  await dialog.getByLabel('Safety stock (L)').fill('30000');
  await dialog.getByLabel('Current level (L)').fill('9000');
  await dialog.getByRole('button', { name: 'Create station' }).click();
  await expect(dialog.locator('.text-risk-high')).toHaveCount(1);
  await dialog.getByLabel('Safety stock (L)').fill('3000');
  await dialog.getByRole('button', { name: 'Create station' }).click();
  await expect(dialog.getByText('This station ID already exists.')).toBeVisible();
  await dialog.getByLabel('Station ID').fill('ST021');
  await dialog.getByRole('button', { name: 'Create station' }).click();
  await expect(page.getByRole('status')).toContainText('Station ST021 Test Corner created.');

  await page.reload();
  await expect(row(page, 'ST021')).toContainText('Rives Depot');
  await page.getByRole('button', { name: 'Edit ST021 Test Corner' }).click();
  await dialog.getByLabel('Window opens').fill('07:30');
  await dialog.getByRole('button', { name: 'Add a tank' }).click();
  await dialog.getByLabel('Capacity (L)').nth(1).fill('15000');
  await dialog.getByLabel('Safety stock (L)').nth(1).fill('2000');
  await dialog.getByLabel('Current level (L)').nth(1).fill('8000');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes to ST021 Test Corner saved.')).toBeVisible();
  await page.reload();
  await expect(row(page, 'ST021')).toContainText('07:30–18:00');
  await expect(row(page, 'ST021')).toContainText('Petrol 95');

  await page.getByRole('button', { name: 'Deactivate ST021 Test Corner' }).click();
  await dialog.getByRole('button', { name: 'Deactivate' }).click();
  await expect(row(page, 'ST021')).toContainText('Inactive');
  await page.reload();
  await expect(row(page, 'ST021')).toContainText('Inactive');
  await page.getByRole('button', { name: 'Reactivate ST021 Test Corner' }).click();
  await expect(page.getByText('ST021 Test Corner is active again.')).toBeVisible();
  await page.reload();
  await expect(row(page, 'ST021')).toContainText('Active');
});
