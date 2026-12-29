// UC-05 and UC-06 on the real API (AC-10 to AC-13): the plan of the page is the plan of the API and of the
// database; the edits by mouse; the exact limit of a quantity; a risk, no risk and an overload.
// The plan is always the same one for the same data (NFR-13), so the stations can be named here.
import type { Limits, PlanView } from '@venzini/contracts';
import type { Page } from '@playwright/test';
import { answerTo, call, DAY, enter, expect, madePlan, planNow, test } from './fixtures';
import { exact, litres, RISK, time, usd } from './words';

const routes = (page: Page) => page.getByRole('region', { name: 'Routes' });
const card = (page: Page, tanker: string, route: string) =>
  routes(page).getByRole('listitem', { name: `${tanker}, route ${route}` });
const impact = (page: Page) => page.getByRole('region', { name: 'Impact of your changes' });
const routeOf = (view: PlanView, station: string) =>
  view.routes.find((r) => r.stops.some((s) => s.station_id === station))!;
const stopOf = (view: PlanView, station: string) =>
  routeOf(view, station).stops.find((s) => s.station_id === station)!;
/** A stop of a route, "Move" buttons and handle included. */
const handle = (page: Page, station: string) =>
  page.getByRole('button', { name: new RegExp(`^Drag .*\\(${station}\\) to reorder`) });

async function planner(page: Page, station: string) {
  await enter(page, 'sara.m');
  const view = await madePlan(page);
  await page.goto(`/planner?station=${station}`);
  await expect(handle(page, station)).toBeVisible();
  return view;
}

/** Drags a stop onto the card of another tanker with the mouse, in small steps, as a hand does. */
async function drag(page: Page, view: PlanView, station: string, tanker: string) {
  // The details of the stop closed and the first card too: both cards then fit in the list.
  await page.goto('/planner');
  const own = routeOf(view, station);
  await card(page, view.routes[0]!.tanker_id, view.routes[0]!.route_id)
    .getByRole('button')
    .first()
    .click();
  await card(page, own.tanker_id, own.route_id).getByRole('button').first().click();
  const target = view.routes.find((r) => r.tanker_id === tanker)!;
  const to = card(page, tanker, target.route_id).getByRole('button').first();
  await to.scrollIntoViewIfNeeded();
  await handle(page, station).hover();
  const [a, b] = [(await handle(page, station).boundingBox())!, (await to.boundingBox())!];
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 8, { steps: 4 });
  // The stop in the hand, above the list.
  await expect(routes(page).getByText(new RegExp(`· ${station}$`))).toHaveCount(2);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 16 });
  await page.mouse.up();
}

test('the page shows the plan of the API, which is the one of the database', async ({
  page,
  venzini,
}) => {
  await enter(page, 'sara.m');
  const view = await madePlan(page);
  await page.goto('/planner');
  const { totals } = view.plan;
  await expect(impact(page)).toContainText(usd(totals.cost_usd!));
  await expect(impact(page)).toContainText(`${totals.km.toFixed(1)} km`);
  await expect(impact(page)).toContainText(litres(totals.litres));
  await expect(impact(page)).toContainText('No risk: this is the optimal plan.');

  const stops = view.routes.flatMap((r) => r.stops);
  await expect(page.locator('.vz-stop')).toHaveCount(stops.length);
  for (const r of view.routes) {
    const own = card(page, r.tanker_id, r.route_id);
    await expect(own).toContainText(r.driver.full_name);
    await expect(own).toContainText(`${r.stops.length} stops · ${r.totals.km.toFixed(1)} km`);
    await expect(own).toContainText(`${time(r.est_departure)}–${time(r.est_return)}`);
    await expect(own).toContainText(`${litres(r.load.assigned_l)} of ${litres(r.load.capacity_l)}`);
    const head = own.getByRole('button').first();
    if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
    for (const s of r.stops) {
      const row = own
        .getByRole('listitem')
        .filter({ hasText: `${s.station_name} · ${s.station_id}` });
      await expect(row).toContainText(RISK[s.risk_level]);
      await expect(row).toContainText(`Arrives ${time(s.est_arrival)}`);
    }
  }
  // One tanker alone on the map.
  await page.getByRole('radio', { name: 'T-02' }).click();
  await expect(page.locator('.vz-stop')).toHaveCount(
    view.routes.filter((r) => r.tanker_id === 'T-02').flatMap((r) => r.stops).length,
  );

  const [stored] = await venzini.sql(
    `SELECT p.total_litres, p.total_km::float AS km, round(p.total_cost_usd, 2)::float AS cost,
       (SELECT count(*)::int FROM route r WHERE r.plan_id = p.plan_id) AS routes,
       (SELECT count(*)::int FROM stop s WHERE s.plan_id = p.plan_id) AS stops,
       (SELECT sum(final_l)::int FROM stop_quantity JOIN stop s USING (stop_id) WHERE s.plan_id = p.plan_id) AS sum
     FROM plan p WHERE p.is_current AND p.delivery_day = '${DAY}'`,
  );
  expect(stored).toMatchObject({
    total_litres: totals.litres,
    sum: totals.litres,
    routes: view.routes.length,
    stops: stops.length,
  });
  expect(usd(stored!.cost as number)).toBe(usd(totals.cost_usd!));
  expect(stored!.km).toBeCloseTo(totals.km, 1);
});

test('dragged onto a full tanker: overload, no approval on the page nor by the API, then reset', async ({
  page,
  venzini,
}) => {
  await enter(page, 'sara.m');
  const view = await madePlan(page);
  const after = await answerTo<PlanView>(page, '/edits', () => drag(page, view, 'ST012', 'T-02'));
  expect(routeOf(after, 'ST012').tanker_id).toBe('T-02');
  const overload = after.risks.find((r) => r.type === 'RISK-01')!;
  const blocked = page.getByRole('alert').filter({ hasText: 'Approval is blocked.' });
  await expect(blocked).toContainText(overload.reason);

  await page.reload();
  await expect(blocked).toContainText(overload.reason);
  await page.getByRole('link', { name: 'Go to approvals' }).click();
  await expect(blocked).toContainText(overload.reason);
  await expect(page.getByRole('button', { name: 'Approve all' })).toBeDisabled();
  for (const r of after.routes) {
    const own = page.getByRole('region', {
      name: `Actions of ${r.tanker_id}, route ${r.route_id}`,
    });
    const full = overload.affected.routes.includes(r.route_id);
    for (const s of r.stops) {
      const button = own.getByRole('button', { name: `Approve ${s.station_id}`, exact: true });
      await expect(button).toBeEnabled({ enabled: !full });
    }
  }
  // Somebody who does not use the page is refused too.
  const id = after.plan.plan_id;
  const expected_version = after.plan.version;
  for (const [path, body] of [
    [`/plans/${id}/decision`, { decision: 'approve_all', expected_version }],
    [
      `/plans/${id}/stops/${stopOf(after, 'ST012').stop_id}/decision`,
      { decision: 'approve', expected_version },
    ],
  ] as const) {
    const res = await call(page, 'POST', path, body);
    expect(res.status(), path).toBe(409);
    expect(await res.text()).toContain('ERR-PLAN-04');
  }
  expect(
    await venzini.sql(
      `SELECT count(*)::int AS n FROM decision_log_entry WHERE delivery_day = '${DAY}'`,
    ),
  ).toEqual([{ n: 0 }]);

  await page.getByRole('link', { name: 'Fix in the planner' }).click();
  await page.getByRole('button', { name: 'Reset to optimal' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset to optimal' }).click();
  await expect(blocked).toHaveCount(0);
  await expect(impact(page)).toContainText('Optimal plan, no changes');
  await page.reload();
  await expect(impact(page)).toContainText(usd(view.plan.totals.cost_usd!));
  expect(routeOf(await planNow(page), 'ST012').tanker_id).toBe('T-01');
});

test('dragged onto a tanker of another warehouse: refused, and nothing changes', async ({
  page,
}) => {
  await enter(page, 'sara.m');
  const view = await madePlan(page);
  await drag(page, view, 'ST012', 'T-03');
  await expect(page.getByRole('alert')).toContainText('WH-RIV');
  await page.reload();
  await expect(impact(page)).toContainText('Optimal plan, no changes');
  expect((await planNow(page)).plan).toEqual(view.plan);
});

test('one edit without a risk and one with a risk, in the words of the API', async ({ page }) => {
  const view = await planner(page, 'ST003');
  const swap = await answerTo<PlanView>(page, '/edits', () =>
    page.getByRole('button', { name: /^Move .*\(ST003\) up$/ }).click(),
  );
  expect(swap.risks).toEqual([]);
  const noRisk = 'No risk: this change keeps all deliveries on time and within limits.';
  await expect(impact(page)).toContainText(noRisk);
  await page.reload();
  await expect(impact(page)).toContainText(noRisk);
  await expect(impact(page)).toContainText(`Optimal ${usd(view.plan.totals.cost_usd!)}`);

  await page.goto('/planner?station=ST019');
  const later = await answerTo<PlanView>(page, '/edits', () =>
    page.getByRole('button', { name: /^Move .*\(ST019\) down$/ }).click(),
  );
  expect(later.risks).toHaveLength(1);
  const [risk] = later.risks;
  await expect(impact(page)).toContainText('Risks of this plan (1)');
  await expect(impact(page)).toContainText(risk!.reason);
  await expect(impact(page)).toContainText(RISK[risk!.severity]);
  await page.reload();
  await expect(impact(page)).toContainText(risk!.reason);
});

test('nothing moves behind the blur of a dialog while a new plan is calculated', async ({
  page,
}) => {
  await planner(page, 'ST019');
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/edits', async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Edit quantity of Diesel for ST019' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Litres').fill('1000');
  await dialog.getByRole('button', { name: 'Save quantity' }).click();
  await expect(dialog.getByRole('button', { name: 'Saving…' })).toBeVisible();
  // The turning icon of "Recalculating…" is there, and stands still.
  const icon = page.locator('#root .animate-spin');
  await expect(icon).toHaveCount(1);
  await expect(icon).toHaveCSS('animation-play-state', 'paused');
  answer();
  await expect(dialog).toHaveCount(0);
});

// What limits each quantity: the tanker, the tank of the station, or the stock of the warehouse.
for (const [station, fuel, limit] of [
  ['ST019', 'DIESEL', 'tanker'],
  ['ST008', 'P95', 'tank'],
  ['ST009', 'P95', 'warehouse'],
] as const)
  test(`the exact maximum is accepted and 1 L more is refused: ${limit}`, async ({
    page,
    venzini,
  }) => {
    const view = await planner(page, station);
    const stop = stopOf(view, station);
    const limits = await answerTo<Limits>(page, '/limits?', () =>
      page
        .getByRole('button', {
          name: `Edit quantity of ${fuel === 'P95' ? 'Petrol 95' : 'Diesel'} for ${station}`,
        })
        .click(),
    );
    expect(limits.binding_limit).toBe(limit);
    const dialog = page.getByRole('dialog');
    const box = dialog.getByLabel('Litres');
    const save = dialog.getByRole('button', { name: 'Save quantity' });
    await expect(dialog).toContainText(limits.hint);
    await box.fill(String(limits.max_l! + 1));
    await expect(dialog.getByRole('alert')).toContainText(limits.max_l!.toLocaleString('en-US'));
    await expect(save).toBeDisabled();
    // The API refuses it too.
    const res = await call(page, 'POST', `/plans/${view.plan.plan_id}/edits`, {
      kind: 'quantity',
      expected_version: view.plan.version,
      stop_id: stop.stop_id,
      fuel_type_id: fuel,
      litres: limits.max_l! + 1,
    });
    expect(res.status()).toBe(400);
    expect(await res.text()).toContain('ERR-VAL-05');

    await box.fill(String(limits.max_l));
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    const saved = await answerTo<PlanView>(page, '/edits', () => save.click());
    expect(stopOf(saved, station).quantities.find((q) => q.fuel_type_id === fuel)!.final_l).toBe(
      limits.max_l,
    );
    await expect(dialog).toHaveCount(0);
    await page.goto(`/planner?station=${station}`);
    await expect(routes(page)).toContainText(new RegExp(exact(litres(limits.max_l!))));
    expect(
      await venzini.sql(
        `SELECT q.final_l FROM stop_quantity q JOIN stop s USING (stop_id) JOIN plan p USING (plan_id)
         WHERE p.is_current AND p.delivery_day = '${DAY}' AND s.station_id = '${station}' AND q.fuel_type_id = '${fuel}'`,
      ),
    ).toEqual([{ final_l: limits.max_l }]);
  });
