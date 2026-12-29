// UI-04 Resources and trips on the real API (UC-02, UC-10): what the dispatcher types is saved once, kept
// after a reload, and not lost when the API fails.
import { expect, login, menu, test } from './fixtures';

test('the dispatcher saves tankers, drivers and stock', async ({ page, venzini }) => {
  await login(page, 'karim.b');
  const tankers = page.getByRole('region', { name: 'Tankers' });
  await tankers.getByRole('switch').first().click();
  await page.getByRole('region', { name: 'Drivers' }).getByRole('switch').first().click();
  const stock = page.getByRole('region', { name: 'Warehouse stock' }).getByRole('textbox').first();
  await stock.fill('12x');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save resources' })).toBeDisabled();
  await stock.fill('61000');
  await page.getByRole('button', { name: 'Save resources' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('listitem')).toHaveCount(3);

  await venzini.stopApi();
  await dialog.getByRole('button', { name: 'Save resources' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Venzini could not be reached. Please try again.',
  );
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(stock).toHaveValue('61000');
  await venzini.startApi();
  await page.getByRole('button', { name: 'Save resources' }).click();
  await dialog.getByRole('button', { name: 'Save resources' }).dblclick();
  await expect(page.getByText('Saved as version 4.')).toBeVisible();
  expect(
    await venzini.sql(
      `SELECT max(version_no)::int AS v FROM resource_version WHERE delivery_day = '2026-11-03'`,
    ),
  ).toEqual([{ v: 4 }]);

  await page.reload();
  await expect(stock).toHaveValue('61000');
  await expect(page.getByText(/Last updated by Karim B\./)).toContainText('version 4');
});

test('a day decided meanwhile: the saved values come back, with the reason', async ({ page }) => {
  await login(page, 'karim.b');
  const stock = page.getByRole('region', { name: 'Warehouse stock' }).getByRole('textbox').first();
  const before = Number(await stock.inputValue()).toLocaleString('en-US');
  await stock.fill('70000');
  await page.route('**/api/v1/resources/2026-11-03', async (route) => {
    const id = '00000000-0000-4000-8000-000000000001';
    if (route.request().method() === 'PUT')
      return route.fulfill({
        status: 409,
        headers: { 'X-Correlation-Id': id },
        json: {
          error: {
            code: 'ERR-VAL-04',
            message:
              'The plan for 03 Nov 2026 is already decided. This data can no longer be changed.',
            correlation_id: id,
          },
        },
      });
    const res = await route.fetch();
    return route.fulfill({ response: res, json: { ...(await res.json()), locked: true } });
  });
  await page.getByRole('button', { name: 'Save resources' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save resources' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('already decided');
  await page.getByRole('dialog').getByRole('button', { name: 'Keep editing' }).click();
  await expect(page.getByRole('status')).toContainText('already decided');
  await expect(page.getByRole('button', { name: 'Save resources' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Warehouse stock' })).toContainText(before);
});

test('trips: departure, return and cancellation, with the refusals of the API', async ({
  page,
}) => {
  await login(page, 'karim.b');
  await page.getByRole('button', { name: 'Previous day' }).click();
  await page.getByRole('button', { name: 'Previous day' }).click();
  await page
    .getByRole('navigation', { name: 'Resources views' })
    .getByRole('link', { name: 'Trips' })
    .click();
  await expect(page.getByRole('region', { name: 'Trips of 01 Nov 2026' })).toBeVisible();
  const dialog = page.getByRole('dialog');
  const planned = page.getByRole('listitem').filter({ hasText: 'Planned' });
  await expect(planned).toHaveCount(2);

  await planned.first().getByRole('button', { name: 'Record departure' }).click();
  await dialog.getByLabel('Date').fill('2030-01-01');
  await dialog.getByRole('button', { name: 'Record departure' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByLabel('Date').fill('2026-11-01');
  await dialog.getByRole('button', { name: 'Record departure' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(planned).toHaveCount(1);

  await planned.first().getByRole('button', { name: 'Cancel trip' }).click();
  await dialog.getByRole('button', { name: 'Cancel trip' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Reason is required.');
  await dialog.getByLabel('Reason').fill('Tanker in repair');
  await dialog.getByRole('button', { name: 'Cancel trip' }).dblclick();
  await expect(page.getByText('Reason: Tanker in repair')).toBeVisible();
  await expect(planned).toHaveCount(0);

  const departed = page.getByRole('listitem').filter({ hasText: 'Departed' });
  const n = await departed.count();
  await departed.first().getByRole('button', { name: 'Record return' }).click();
  await dialog.getByRole('button', { name: 'Record return' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(departed).toHaveCount(n - 1);
  await page.reload();
  await expect(page.getByText('Reason: Tanker in repair')).toBeVisible();
  await expect(planned).toHaveCount(0);
  await expect(departed).toHaveCount(n - 1);
  await menu(page, 'Resources').click();
});
