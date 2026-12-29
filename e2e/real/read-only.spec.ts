// UC-02, UC-10 and AC-02, AC-19 on the real API: the resources and trips of the page are those of the
// database, and the manager only reads them.
import type { Resources, TripList } from '@venzini/contracts';
import { answerTo, call, DAY, enter, expect, someoneElse, test } from './fixtures';
import { litres, time } from './words';

test('the resources saved by the dispatcher are read by the manager, who cannot change them', async ({
  page,
  browser,
  venzini,
}) => {
  await enter(page, 'karim.b');
  const stock = page.getByLabel(/^Stock, .*, Diesel, litres$/).first();
  await stock.fill('43210');
  await page.getByRole('switch', { name: 'T-04 available' }).click();
  await page.getByRole('button', { name: 'Save resources' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save resources' }).click();
  await expect(page.getByText(/^Saved as version/)).toBeVisible();
  await page.reload();
  await expect(stock).toHaveValue('43210');
  await expect(page.getByRole('switch', { name: 'T-04 available' })).not.toBeChecked();
  expect(
    await venzini.sql(
      `SELECT a.available, (SELECT count(*)::int FROM warehouse_stock w
         WHERE w.resource_version_id = v.resource_version_id AND w.stock_l = 43210 AND w.fuel_type_id = 'DIESEL') AS stock
       FROM resource_version v JOIN tanker_availability a USING (resource_version_id)
       WHERE v.delivery_day = '${DAY}' AND a.tanker_id = 'T-04' ORDER BY v.version_no DESC LIMIT 1`,
    ),
  ).toEqual([{ available: false, stock: 1 }]);

  const sara = await someoneElse(browser, venzini, 'sara.m');
  const r = await answerTo<Resources>(sara, `/resources/${DAY}`, () => sara.goto('/resources'));
  const main = sara.getByRole('main');
  await expect(main).toContainText('Last updated by Karim B.');
  await expect(main).toContainText(litres(43210));
  for (const s of r.stock) await expect(main).toContainText(litres(s.stock_l));
  await expect(main).toContainText(
    `${r.tankers.filter((t) => t.available).length} of ${r.tankers.length} available`,
  );
  await expect(main.getByRole('switch')).toHaveCount(0);
  await expect(main.getByRole('textbox')).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Save resources' })).toHaveCount(0);
  expect((await call(sara, 'PUT', `/resources/${DAY}`, {})).status()).toBe(403);
  await sara.context().close();
});

test('the trips of the page are those of the database, and the manager cannot record one', async ({
  page,
  venzini,
}) => {
  await enter(page, 'sara.m');
  await page.goto('/resources/trips');
  await page.getByRole('button', { name: 'Previous day' }).click();
  const trips = await answerTo<TripList>(page, 'day=2026-11-01', () =>
    page.getByRole('button', { name: 'Previous day' }).click(),
  );
  const rows = page.getByRole('region', { name: 'Trips of 01 Nov 2026' }).getByRole('listitem');
  await expect(rows).toHaveCount(trips.items.length);
  const stored = await venzini.sql(
    `SELECT r.route_id, r.tanker_id, r.trip_status::text AS status FROM route r JOIN plan p USING (plan_id)
     WHERE p.is_current AND p.delivery_day = '2026-11-01'`,
  );
  expect(stored).toHaveLength(trips.items.length);
  for (const t of stored)
    await expect(rows.filter({ hasText: `${t.route_id} · ${t.tanker_id}` })).toContainText(
      new RegExp(t.status as string, 'i'),
    );
  for (const t of trips.items.filter((x) => x.time_gap_min !== null)) {
    const row = rows.filter({ hasText: t.route_id });
    await expect(row).toContainText(`${time(t.actual_departure!)} → ${time(t.actual_return!)}`);
    await expect(row).toContainText(`${Math.abs(t.time_gap_min!)} min`);
  }
  await expect(
    page.getByRole('main').getByRole('button', { name: /Record|Cancel|Correct/ }),
  ).toHaveCount(0);
  const { route_id } = trips.items[0]!;
  expect(
    (await call(page, 'PATCH', `/trips/${route_id}`, { cancel: true, reason: 'x' })).status(),
  ).toBe(403);
});
