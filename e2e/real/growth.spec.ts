// UC-03, UC-11 with AC-03, TC-SCAL-01 (NFR-04) and TC-OBS-01 (NFR-30) on the real API.
import type { Forecast, Network } from '@venzini/contracts';
import type { Page } from '@playwright/test';
import {
  answerTo,
  DAY,
  enter,
  expect,
  fillLogin,
  login,
  madePlan,
  menu,
  PASSWORD,
  someoneElse,
  test,
} from './fixtures';
import { litres, RISK } from './words';

const active = `SELECT station_id FROM station WHERE status = 'active' ORDER BY 1`;

test('one marker per active station, with its risk; its levels are those of the database', async ({
  page,
  browser,
  venzini,
}) => {
  await enter(page, 'sara.m');
  const network = await answerTo<Network>(page, '/network?', () => page.reload());
  const markers = page.locator('.leaflet-marker-icon:has(.vz-marker)');
  const titles = network.stations.map(
    (s) =>
      `${s.name} (${s.station_id}), ${s.risk_level ? `${RISK[s.risk_level].toLowerCase()} risk` : 'no data'}`,
  );
  await expect(markers).toHaveCount(titles.length);
  const shown = await markers.evaluateAll((all) =>
    all.map((m) => m.getAttribute('title')!.toLowerCase()),
  );
  expect(shown.sort((a, b) => a.localeCompare(b))).toEqual(
    titles.map((t) => t.toLowerCase()).sort((a, b) => a.localeCompare(b)),
  );
  expect((await venzini.sql(active)).map((s) => s.station_id)).toEqual(
    network.stations.map((s) => s.station_id).sort((a, b) => a.localeCompare(b)),
  );

  await page.locator('.leaflet-marker-icon[title*="(ST005)"]').click();
  const levels = await venzini.sql(
    `SELECT current_level_l AS level, capacity_l AS capacity FROM tank WHERE station_id = 'ST005'`,
  );
  expect(levels).toHaveLength(2);
  for (const t of levels)
    await expect(page.getByRole('main')).toContainText(
      `${litres(t.level as number)} of ${litres(t.capacity as number)}`,
    );

  // A station closed by the admin leaves the map.
  const nadia = await someoneElse(browser, venzini, 'nadia.a');
  await menu(nadia, 'Stations').click();
  await nadia.getByRole('button', { name: /^Deactivate ST005 / }).click();
  await nadia.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
  await expect(nadia.getByRole('row').filter({ hasText: 'ST005' })).toContainText('Inactive');
  await nadia.context().close();
  await page.reload();
  await expect(markers).toHaveCount(titles.length - 1);
  await expect(page.locator('.leaflet-marker-icon[title*="(ST005)"]')).toHaveCount(0);
});

test('TC-SCAL-01: a station added on the page is on the map, has a forecast and is in the plan', async ({
  page,
  browser,
  venzini,
}) => {
  await enter(page, 'nadia.a');
  await menu(page, 'Stations').click();
  await page.getByRole('button', { name: 'New station' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Station ID').fill('ST021');
  await dialog.getByLabel('Name').fill('Test Corner');
  await dialog.getByLabel('Region').selectOption({ index: 1 });
  await dialog.getByLabel('Latitude').fill('36.8');
  await dialog.getByLabel('Longitude').fill('10.1');
  await dialog.getByLabel('Fuel type').selectOption({ label: 'Diesel' });
  await dialog.getByLabel('Capacity (L)').fill('20000');
  await dialog.getByLabel('Safety stock (L)').fill('3000');
  await dialog.getByLabel('Current level (L)').fill('3500');
  await dialog.getByRole('button', { name: 'Create station' }).click();
  await expect(page.getByRole('status')).toContainText('Station ST021 Test Corner created.');
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: 'ST021' })).toContainText('Active');

  const sara = await someoneElse(browser, venzini, 'sara.m');
  await expect(sara.locator('.leaflet-marker-icon[title^="Test Corner (ST021), "]')).toHaveCount(1);
  const f = await answerTo<Forecast>(sara, '/forecasts?station=ST021', () =>
    sara.goto('/forecast?station=ST021'),
  );
  expect(f.baseline).toBe('similar_stations');
  await expect(sara.getByRole('main')).toContainText(litres(f.daily[0]!.litres));
  await expect(sara.getByRole('main')).toContainText('Uncertain forecast');
  const stop = (await madePlan(sara)).routes
    .flatMap((r) => r.stops)
    .find((s) => s.station_id === 'ST021')!;
  expect(stop.quantities[0]!.final_l).toBeGreaterThan(0);
  await sara.goto('/approvals');
  await expect(sara.getByRole('listitem', { name: 'Test Corner (ST021)' })).toContainText(
    `Diesel ${litres(stop.quantities[0]!.final_l)}`,
  );
  await sara.context().close();
});

/** Every answer of the API the page received. */
function record(page: Page) {
  const seen: { id: string; method: string; status: number; path: string }[] = [];
  page.on('response', (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith('/api/'))
      seen.push({
        id: r.headers()['x-correlation-id']!,
        method: r.request().method(),
        status: r.status(),
        path: pathname,
      });
  });
  return seen;
}

/** The address of a log line, ":id" standing for one part, as a pattern. */
const route = (path: string) => new RegExp(`^${path.replace(/:\w+/g, '[^/]+')}$`);

test('TC-OBS-01: every action of a page is in the log, with who, what, when and the result', async ({
  page,
  venzini,
}) => {
  const received = record(page);
  const started = Date.now();
  await login(page, 'sara.m', 'a-wrong-password');
  await expect(page.getByRole('alert')).toBeVisible();
  const before = received.length;
  await fillLogin(page, 'sara.m');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await menu(page, 'Delivery plan').click();
  await page.getByRole('button', { name: 'Generate plan' }).click();
  await answerTo(page, '/edits', () =>
    page
      .getByRole('button', { name: /^Move .* down$/ })
      .first()
      .click(),
  );
  await menu(page, 'Approvals').click();
  await page
    .getByRole('button', { name: /^Approve ST/ })
    .first()
    .click();
  await expect(page.getByText(/^ST\d+ approved\.$/)).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByLabel('Login')).toBeVisible();
  const ended = Date.now();
  // The login page may still ask who is there: what comes after this moment is not checked.
  const seen = [...received];

  const lines = async () =>
    (await venzini.logs()).filter((l) => l.msg === 'request completed' && l.correlation_id);
  await expect
    .poll(async () => {
      const ids = new Set((await lines()).map((l) => l.correlation_id));
      return seen.filter((s) => !ids.has(s.id));
    })
    .toEqual([]);
  const logs = await venzini.logs();
  const requests = await lines();
  const [me] = await venzini.sql(`SELECT id FROM app_user WHERE login = 'sara.m'`);
  const loginAt = seen.findIndex((s, i) => i >= before && s.path === '/api/v1/auth/login');
  expect(loginAt).toBeGreaterThan(0);
  for (const [i, s] of seen.entries()) {
    const own = requests.filter((l) => l.correlation_id === s.id);
    expect(own, s.path).toHaveLength(1);
    const line = own[0]!;
    expect(line).toMatchObject({ method: s.method, status: s.status });
    expect(s.path).toMatch(route(line.route as string));
    expect(new Date(line.time as string | number).getTime()).toBeGreaterThanOrEqual(started - 1000);
    expect(new Date(line.time as string | number).getTime()).toBeLessThanOrEqual(ended + 1000);
    expect(line.duration_ms).toEqual(expect.any(Number));
    if (i > loginAt && s.status < 400)
      expect(line, s.path).toMatchObject({ user_id: me!.id, role: 'manager' });
  }

  // What the actions were: the logins, the plan, and the decision with the ID of its request.
  const events = logs.filter((l) => l.log === 'OBS-L3').map((l) => l.event);
  // The pages ask who is there before a login and after a logout: refused, and logged too.
  expect(events.filter((e) => e !== 'session.refused')).toEqual([
    'login.failure',
    'login.success',
    'logout',
  ]);
  expect(logs.filter((l) => l.log === 'OBS-L5')).toHaveLength(1);
  const approval = seen.find((s) => s.path.endsWith('/decision'))!;
  expect(
    await venzini.sql(`SELECT decision, correlation_id FROM decision_log_entry
    WHERE delivery_day = '${DAY}'`),
  ).toContainEqual({
    decision: 'approved',
    correlation_id: approval.id,
  });
  const text = JSON.stringify(logs);
  expect(text).not.toContain(PASSWORD);
  expect(text).not.toContain('a-wrong-password');
});

test('TC-OBS-01: a change of the administrator is in the log, before and after, without the password', async ({
  page,
  venzini,
}) => {
  await enter(page, 'nadia.a');
  await menu(page, 'Users').click();
  await page
    .getByRole('row')
    .filter({ hasText: 'karim.b' })
    .getByRole('button', { name: /^Edit / })
    .click();
  await page.getByRole('dialog').getByLabel('Role').selectOption({ label: 'Operations manager' });
  await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: 'karim.b' })).toContainText(
    'Operations manager',
  );

  const [ids] = await venzini.sql(`SELECT
    (SELECT id FROM app_user WHERE login = 'nadia.a') AS admin,
    (SELECT id FROM app_user WHERE login = 'karim.b') AS karim`);
  const change = (await venzini.logs()).filter((l) => l.log === 'OBS-L4');
  expect(change).toHaveLength(1);
  expect(change[0]).toMatchObject({
    actor_id: ids!.admin,
    actor_role: 'admin',
    user_id: ids!.karim,
    before: { role: 'dispatcher' },
    after: { role: 'manager' },
    correlation_id: expect.any(String),
  });
  expect(JSON.stringify(change)).not.toMatch(/password|hash/i);
});
