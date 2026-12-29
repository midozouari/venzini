// UC-07 and UC-08 on the real API (AC-14, AC-15): nothing is approved without a manager, each decision makes
// one full entry in the log, and everybody can read the log but nobody can change it.
import type { DecisionEntry, DecisionList } from '@venzini/contracts';
import { answerTo, call, DAY, enter, expect, madePlan, menu, someoneElse, test } from './fixtures';
import { day, usd } from './words';

const entries = `SELECT scope, decision, station_id, note, (SELECT login FROM app_user u WHERE u.id = e.user_id) AS by
  FROM decision_log_entry e WHERE delivery_day = '${DAY}' ORDER BY decided_at, scope`;

test('one approval, then the rest: the day is decided, locked and can be driven', async ({
  page,
  browser,
  venzini,
}) => {
  await enter(page, 'sara.m');
  const view = await madePlan(page);
  const stops = view.routes.flatMap((r) => r.stops);
  const first = stops[0]!;
  const row = page.getByRole('listitem', { name: `${first.station_name} (${first.station_id})` });
  await page.goto('/approvals');
  await expect(page.getByText(`${stops.length} pending`)).toBeVisible();
  // Before a decision there is no trip.
  expect(await (await call(page, 'GET', `/trips?day=${DAY}`)).json()).toMatchObject({ items: [] });

  await row.getByRole('button', { name: `Approve ${first.station_id}`, exact: true }).click();
  await expect(row).toContainText('Approved');
  await page.reload();
  await expect(row).toContainText('Approved');
  await expect(page.getByText(`${stops.length - 1} pending`)).toBeVisible();
  expect(await venzini.sql(entries)).toEqual([
    {
      scope: 'action',
      decision: 'approved',
      station_id: first.station_id,
      note: null,
      by: 'sara.m',
    },
  ]);

  await page.getByRole('button', { name: 'Approve all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve all' }).click();
  await expect(page.getByText(`${stops.length - 1} actions approved.`)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('status')).toContainText('Plan for 03 Nov 2026 decided.');
  await expect(page.getByRole('button', { name: /^(Approve|Reject)/ })).toHaveCount(0);
  await expect(page.getByText('Approved', { exact: true })).toHaveCount(stops.length);
  expect(
    await venzini.sql(
      `SELECT DISTINCT p.status::text AS plan, s.decision_status::text AS stop, v.locked FROM plan p
       JOIN stop s USING (plan_id) JOIN resource_version v USING (resource_version_id)
       WHERE p.is_current AND p.delivery_day = '${DAY}'`,
    ),
  ).toEqual([{ plan: 'decided', stop: 'approved', locked: true }]);

  const karim = await someoneElse(browser, venzini, 'karim.b');
  await expect(karim.getByRole('status')).toContainText('already decided');
  await expect(karim.getByRole('switch')).toHaveCount(0);
  await menu(karim, 'Trips').click();
  await expect(karim.getByRole('button', { name: 'Record departure' })).toHaveCount(
    view.routes.length,
  );
  await karim.context().close();
});

test('reject all: nothing leaves, and the log says who decided', async ({ page, venzini }) => {
  await enter(page, 'sara.m');
  const view = await madePlan(page);
  const n = view.routes.flatMap((r) => r.stops).length;
  await page.goto('/approvals');
  await page.getByRole('button', { name: 'Reject all' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(`Reject all ${n} pending actions?`);
  await dialog.getByRole('button', { name: 'Back' }).click();
  expect(await venzini.sql(entries)).toEqual([]);
  await page.getByRole('button', { name: 'Reject all' }).click();
  await dialog.getByRole('button', { name: 'Reject all' }).click();
  await expect(page.getByText(`${n} actions rejected.`)).toBeVisible();
  await page.reload();
  await expect(page.getByText('Rejected', { exact: true })).toHaveCount(n);
  const log = await venzini.sql(entries);
  expect(log.filter((e) => e.scope === 'plan')).toEqual([
    { scope: 'plan', decision: 'rejected', station_id: null, note: null, by: 'sara.m' },
  ]);
  await page.goto('/resources/trips');
  await expect(page.getByText('No trips for 03 Nov 2026')).toBeVisible();
});

test('the dispatcher and the admin cannot decide, also without the page', async ({
  page,
  browser,
  venzini,
}) => {
  await enter(page, 'sara.m');
  const { plan, routes } = await madePlan(page);
  for (const who of ['karim.b', 'nadia.a']) {
    const other = await someoneElse(browser, venzini, who);
    const stop = routes[0]!.stops[0]!.stop_id;
    const body = { expected_version: plan.version };
    for (const res of [
      await call(other, 'POST', `/plans/${plan.plan_id}/decision`, {
        ...body,
        decision: 'approve_all',
      }),
      await call(other, 'POST', `/plans/${plan.plan_id}/stops/${stop}/decision`, {
        ...body,
        decision: 'approve',
      }),
    ])
      expect(res.status(), who).toBe(403);
    await other.context().close();
  }
  expect(await venzini.sql(entries)).toEqual([]);
});

for (const who of ['sara.m', 'karim.b', 'nadia.a'])
  test(`${who} reads the history, newest first, and nobody can change it`, async ({
    page,
    venzini,
  }) => {
    await enter(page, who);
    const list = await answerTo<DecisionList>(page, '/decisions', () =>
      menu(page, 'Decision history').click(),
    );
    const rows = page.getByRole('region', { name: 'Decisions' }).locator('tbody tr');
    await expect(rows).toHaveCount(list.items.length);
    for (const [i, d] of list.items.entries()) {
      await expect(rows.nth(i)).toContainText(d.manager.full_name);
      await expect(rows.nth(i)).toContainText(d.decision === 'approved' ? 'Approved' : 'Rejected');
      await expect(rows.nth(i)).toContainText(d.station_id ?? 'Whole plan');
    }
    const stored = await venzini.sql(
      'SELECT entry_id FROM decision_log_entry ORDER BY decided_at DESC, entry_id DESC',
    );
    expect(list.total).toBe(stored.length);
    const times = list.items.map((d) => d.decided_at);
    expect(times).toEqual([...times].sort((a, b) => b.localeCompare(a)));

    await expect(page.getByText('View only').first()).toBeVisible();
    await expect(
      page.getByRole('main').getByRole('button', { name: /edit|delete|remove/i }),
    ).toHaveCount(0);
    const id = list.items[0]!.entry_id;
    for (const method of ['PUT', 'PATCH', 'DELETE'])
      expect((await call(page, method, `/decisions/${id}`, {})).status(), method).toBe(404);

    // The filter and the search are in the address, so a reload keeps them.
    const rejected = await answerTo<DecisionList>(page, 'type=rejected', () =>
      page.getByLabel('Action').selectOption('rejected'),
    );
    await page.reload();
    await expect(rows).toHaveCount(rejected.items.length);
    await expect(page.getByRole('region', { name: 'Decisions' })).not.toContainText('Approved');
  });

test('the entry of an edited delivery: recommended and final, risk, cost, note, versions', async ({
  page,
  venzini,
}) => {
  await enter(page, 'sara.m');
  const view = await madePlan(page);
  const stop = view.routes.flatMap((r) => r.stops).find((s) => s.station_id === 'ST019')!;
  const edited = await call(page, 'POST', `/plans/${view.plan.plan_id}/edits`, {
    kind: 'reorder',
    expected_version: view.plan.version,
    stop_id: stop.stop_id,
    position: 2,
  });
  expect(edited.ok()).toBe(true);
  await page.goto('/approvals');
  await page.getByRole('button', { name: 'Approve ST019', exact: true }).click();
  await expect(page.getByText('ST019 approved.')).toBeVisible();

  await menu(page, 'Decision history').click();
  const e = await answerTo<DecisionEntry>(page, '/decisions/', () =>
    page
      .getByRole('link', { name: /Open the decision of/ })
      .first()
      .click(),
  );
  const panel = page.getByRole('dialog');
  const check = async () => {
    await expect(panel).toContainText('Approved: ST019');
    await expect(panel).toContainText(`Sara M.`);
    await expect(panel).toContainText(`delivery day ${day(DAY)}`);
    await expect(panel).toContainText('Edited plan');
    await expect(panel).toContainText(e.edits[0]!.summary);
    await expect(panel).toContainText(e.risks_shown[0]!.reason);
    await expect(panel).toContainText(usd(e.cost_optimal!));
    await expect(panel).toContainText(usd(e.cost_final!));
    await expect(panel).toContainText('No note.');
    await expect(
      panel
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: 'Estimated arrival' }) }),
    ).toContainText('Changed');
    await panel.getByText('Input versions').click();
    for (const version of Object.values(e.input_versions))
      await expect(panel).toContainText(version);
  };
  await check();
  await page.reload();
  await check();
  const [stored] = await venzini.sql(
    `SELECT was_edited, cost_final::float AS cost, jsonb_array_length(risks_shown) AS risks FROM decision_log_entry WHERE entry_id = '${e.entry_id}'`,
  );
  expect(stored).toMatchObject({ was_edited: true, risks: e.risks_shown.length });
  expect(usd(stored!.cost as number)).toBe(usd(e.cost_final!));
});
