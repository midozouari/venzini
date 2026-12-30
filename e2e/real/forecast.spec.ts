// UC-04 and AC-04 on the real API: the numbers of the forecast pages are the answers of the API, the stored
// forecasts of the database, and the totals are their sums.
import type { Forecast, ForecastTotals } from '@venzini/contracts';
import type { Page } from '@playwright/test';
import { answerTo, call, enter, expect, test } from './fixtures';
import { day, litres } from './words';

/** The cells of every row of a table, without its head. */
const cells = (page: Page) =>
  page
    .getByRole('table')
    .first()
    .locator('tbody tr')
    .evaluateAll((rows) =>
      rows.map((r) => [...r.querySelectorAll('th, td')].map((c) => c.textContent)),
    );

test('7 days of a station: the page, the API and the database say the same', async ({
  page,
  venzini,
}) => {
  await enter(page, 'sara.m');
  const open = () => page.goto('/forecast?station=ST005&fuel=P95');
  const f = await answerTo<Forecast>(page, '/forecasts?', open);
  expect(f.daily.map((d) => d.date)).toEqual([3, 4, 5, 6, 7, 8, 9].map((d) => `2026-11-0${d}`));
  await expect(page.getByRole('main')).toContainText(`${f.overall_confidence}%`);
  const table = async () => {
    await page.getByRole('button', { name: /Show as table/ }).click();
    return (await cells(page)).slice(-7);
  };
  const shown = await table();
  for (const [i, d] of f.daily.entries()) {
    const [date, , value, range, confidence] = shown[i]!;
    expect(date).toContain(day(d.date));
    expect(value).toBe(litres(d.litres));
    expect(range).toBe(`${litres(d.band_low).slice(0, -2)}–${litres(d.band_high)}`);
    expect(confidence).toBe(`${d.confidence}%`);
  }
  const [stored] = await venzini.sql(
    `SELECT daily_values FROM forecast WHERE station_id = 'ST005' AND fuel_type_id = 'P95' AND model_version = '${f.model_version}'`,
  );
  expect((stored!.daily_values as { litres: number }[]).map((d) => litres(d.litres))).toEqual(
    shown.map((row) => row[2]),
  );
  await page.reload();
  expect(await table()).toEqual(shown);
});

// A key pressed just after the choice acted on the old forecast, which then disappeared with it (UC-04 by keyboard,
// once in CI). The browser gives the page no key and no click before the task that this message starts.
test('another fuel: the old forecast is gone before the next key or click', async ({ page }) => {
  await enter(page, 'sara.m');
  await page.goto('/forecast?station=ST005&fuel=P95');
  const table = page.getByRole('button', { name: 'Show as table' });
  await expect(table).toBeVisible();
  const oldStays = await table.evaluate((old) => {
    const next = new Promise<boolean>((done) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => done(old.isConnected);
      port2.postMessage(null);
    });
    const other = document.querySelector<HTMLElement>('[role=radio][aria-checked=false]')!;
    other.click();
    return next;
  });
  expect(oldStays).toBe(false);
  await expect(page).toHaveURL(/fuel=DIESEL/);
  await table.click();
  await expect(page.getByRole('table')).toBeVisible();
});

test('totals: the network is the sum of its warehouses, and of the stations in the database', async ({
  page,
  venzini,
}) => {
  await enter(page, 'sara.m');
  const totals = await answerTo<ForecastTotals>(page, '/forecasts/totals?', () =>
    page.goto('/forecast/totals'),
  );
  await page.getByRole('button', { name: 'Show as table' }).click();
  const network = (await cells(page)).map((row) => row[1]);
  expect(network).toEqual(totals.groups[0]!.days.map((d) => litres(d.total_l)));

  await page.getByRole('radio', { name: 'By warehouse' }).click();
  const tables = page.getByRole('region', { name: /forecast total/ }).getByRole('table');
  await expect(tables).toHaveCount(3);
  const number = (text: string | null) => Number(text!.replace(/[ ,L]/g, ''));
  const sums = Array<number>(7).fill(0);
  for (const t of await tables.all())
    for (const [i, text] of (
      await t.locator('tbody tr td:nth-child(2)').allTextContents()
    ).entries())
      sums[i]! += number(text);
  expect(sums).toEqual(network.map((text) => number(text!)));

  const stored = await venzini.sql(
    `SELECT v.value->>'date' AS date, sum((v.value->>'litres')::int)::int AS total
     FROM forecast f JOIN station s USING (station_id), jsonb_array_elements(f.daily_values) v
     WHERE f.fuel_type_id = '${totals.fuel_type_id}' AND f.model_version IN ('fc-stat-1.0.0', 'fc-ml-1.0.0') AND s.status = 'active'
     GROUP BY 1 ORDER BY 1`,
  );
  expect(stored.map((r) => litres(r.total as number))).toEqual(network);
});

test('the dispatcher sees the totals of the warehouses and never one of a station (D-17)', async ({
  page,
}) => {
  await enter(page, 'karim.b');
  const totals = await answerTo<ForecastTotals>(page, '/forecasts/totals?', () =>
    page.goto('/resources/warehouse-forecast'),
  );
  const regions = page.getByRole('region', { name: /forecast total/ });
  await expect(regions).toHaveCount(totals.groups.length);
  for (const [i, g] of totals.groups.entries())
    await expect(regions.nth(i)).toContainText(litres(g.days[0]!.total_l));
  await expect(page.getByRole('main')).not.toContainText(/ST\d{3}/);
  await expect(page.getByRole('radio', { name: 'Network' })).toHaveCount(0);
  for (const path of [
    '/forecasts?station=ST001&fuel=P95',
    '/forecasts/totals?level=network&fuel=P95',
  ])
    expect((await call(page, 'GET', path)).status(), path).toBe(403);
});
