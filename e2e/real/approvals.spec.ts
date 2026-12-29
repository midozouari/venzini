// UI-06 Approvals, then trips and history, on the real API (UC-07, UC-08, UC-10).
import type { PlanView, StopDecisionResponse } from '@venzini/contracts';
import type { Page } from '@playwright/test';
import { answerTo, expect, login, menu, test } from './fixtures';

const generate = async (page: Page) => {
  await menu(page, 'Delivery plan').click();
  const view = await answerTo<PlanView>(page, '/plans', () =>
    page.getByRole('button', { name: 'Generate plan' }).click(),
  );
  await expect(page.getByRole('region', { name: 'Routes' })).toBeVisible();
  return view;
};
const entries = `SELECT count(*)::int AS n FROM decision_log_entry WHERE delivery_day = '2026-11-03'`;

test('approve, reject with new resources, decide the rest, record the trips, read the history', async ({
  page,
  browser,
  venzini,
}) => {
  test.setTimeout(120_000);
  await login(page, 'sara.m');
  const view = await generate(page);
  const [first, ...others] = view.routes.flatMap((r) => r.stops);
  await menu(page, 'Approvals').click();
  const button = (what: string, station: string) =>
    page.getByRole('button', { name: `${what} ${station}`, exact: true });

  await button('Approve', others[0]!.station_id).dblclick();
  await expect(page.getByText(`${others[0]!.station_id} approved.`)).toBeVisible();
  expect(await venzini.sql(entries)).toEqual([{ n: 1 }]);
  for (const s of others.slice(1)) {
    await button('Approve', s.station_id).click();
    await expect(page.getByText(`${s.station_id} approved.`)).toBeVisible();
  }

  // The dispatcher leaves one driver: the plan made after the rejection can't keep every approval.
  const karim = await (await browser.newContext({ baseURL: venzini.url })).newPage();
  await login(karim, 'karim.b');
  const drivers = karim
    .getByRole('region', { name: 'Drivers' })
    .getByRole('switch', { checked: true });
  await expect(drivers.first()).toBeVisible();
  while ((await drivers.count()) > 1) await drivers.first().click();
  await karim.getByRole('button', { name: 'Save resources' }).click();
  await karim.getByRole('dialog').getByRole('button', { name: 'Save resources' }).click();
  await expect(karim.getByText(/^Saved as version/)).toBeVisible();

  await button('Reject', first!.station_id).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).not.toContainText('route changes');
  await dialog.getByLabel('Note (optional)').fill('Station closed for works');
  await page.screenshot({ path: 'test-results/shots/reject-dialog.png' });
  const { replan } = await answerTo<StopDecisionResponse>(page, '/decision', () =>
    dialog.getByRole('button', { name: `Reject ${first!.station_id}` }).dblclick(),
  );
  expect(replan!.no_longer_served.length).toBeGreaterThan(0);
  const lost = page.getByRole('list', { name: 'No longer served' }).getByRole('listitem');
  await expect(lost).toHaveCount(replan!.no_longer_served.length);
  for (const [i, l] of replan!.no_longer_served.entries()) {
    await expect(lost.nth(i)).toContainText(new RegExp(l.risk_level, 'i'));
    await expect(lost.nth(i)).toContainText(l.station_id);
  }
  const unserved = page.getByRole('region', { name: 'Not served today' });
  await expect(unserved).toContainText(
    `${first!.station_id}: Not dispatched: the manager rejected this delivery.`,
  );
  await expect(page.getByRole('region', { name: 'Good to know' })).toContainText(
    'no driver is available',
  );
  await page.screenshot({ path: 'test-results/shots/no-longer-served.png' });

  // Nothing was left to decide, so the day is decided, and the page says so.
  await expect(page.getByText(/Plan for 03 Nov 2026 decided/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Plan for 03 Nov 2026 decided/)).toBeVisible();
  await expect(unserved).toContainText(`${first!.station_id}: Not dispatched`);

  await karim.reload();
  await expect(karim.getByRole('status').first()).toContainText('already decided');
  await expect(karim.getByRole('button', { name: 'Save resources' })).toHaveCount(0);
  await menu(karim, 'Trips').click();
  await karim.getByRole('button', { name: 'Record departure' }).first().click();
  await karim.getByRole('dialog').getByRole('button', { name: 'Record departure' }).click();
  await expect(karim.getByText('Departed').first()).toBeVisible();
  await karim.reload();
  await expect(karim.getByText('Departed').first()).toBeVisible();
  await karim.context().close();

  await menu(page, 'Decision history').click();
  await page.getByRole('searchbox').fill(first!.station_id);
  await page.getByRole('row').filter({ hasText: 'Rejected' }).first().getByRole('link').click();
  await expect(dialog).toContainText('Station closed for works');
  for (const label of ['Driver', 'Trip', 'Delivery window'])
    await expect(dialog.getByRole('rowheader', { name: label, exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/shots/history-entry.png' });
  await page.goto('/history/unknown-entry');
  await expect(dialog).toContainText('Check the address');
  await expect(dialog).not.toContainText('demo');
});
