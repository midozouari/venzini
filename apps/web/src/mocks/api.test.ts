// @vitest-environment node
import {
  canCall,
  compareText,
  DecisionEntry,
  DecisionList,
  ENDPOINT_ACCESS,
  ErrorBody,
  MeResponse,
  Network,
  PlanDecisionResponse,
  PlanView,
  Resources,
  StopDecisionResponse,
  Trip,
  TripList,
  type EndpointId,
  type Role,
} from '@venzini/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { server } from './node';
import { store } from './store';

const BASE = 'http://localhost/api/v1';
const DAY = '2026-11-03';

async function call(method: string, path: string, body?: unknown, csrf = true) {
  const write = method !== 'GET';
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(write && csrf ? { 'X-Requested-With': 'venzini' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

const LOGINS: Record<Role, string> = { manager: 'sara.m', dispatcher: 'karim.b', admin: 'nadia.a' };
const login = (who: string, password = 'venzini-demo') =>
  call('POST', '/auth/login', { login: who, password });
const errorCode = (r: { body: unknown }) => ErrorBody.parse(r.body).error.code;

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());
beforeEach(() => store.reset());

describe('role matrix on every endpoint (SDD 6.1.1, TC-SEC-01, AC-01)', () => {
  const requests: [EndpointId, string, string, unknown?][] = [
    ['API-03', 'GET', '/me'],
    ['API-04', 'GET', '/users'],
    ['API-04', 'POST', '/users', {}],
    ['API-05', 'GET', '/stations'],
    ['API-05', 'POST', '/stations', {}],
    ['API-06', 'GET', `/resources/${DAY}`],
    ['API-07', 'PUT', `/resources/${DAY}`, {}],
    ['API-08', 'PATCH', '/trips/R-09', {}],
    ['API-09', 'GET', '/network'],
    ['API-10', 'GET', '/forecasts?station=ST014&fuel=DIESEL'],
    ['API-11', 'POST', '/plans', {}],
    ['API-12', 'GET', '/plans/PL-2211'],
    ['API-13', 'POST', '/plans/PL-2211/edits', {}],
    ['API-14', 'GET', '/plans/PL-2211/limits?stop=S-01&fuel=P95'],
    ['API-15', 'POST', '/plans/PL-2211/stops/S-01/decision', {}],
    ['API-16', 'POST', '/plans/PL-2211/decision', {}],
    ['API-17', 'GET', '/decisions'],
    ['API-18', 'GET', '/decisions/unknown'],
    ['API-19', 'GET', '/forecasts/totals?level=warehouse&fuel=P95'],
    ['API-P1', 'GET', '/reference'],
    ['API-P2', 'GET', `/plans?day=${DAY}`],
    ['API-P3', 'GET', '/trips?day=2026-11-01'],
  ];

  it('covers every endpoint of the table', () => {
    const covered = new Set(requests.map((r) => r[0]));
    const all = Object.keys(ENDPOINT_ACCESS).filter(
      (e) => !['API-01', 'API-02', 'API-P4'].includes(e),
    );
    expect([...covered].sort(compareText)).toEqual(all.sort(compareText));
  });

  for (const role of ['manager', 'dispatcher', 'admin'] as Role[])
    it(`allows and refuses exactly what the ${role} may do`, async () => {
      expect((await login(LOGINS[role])).status).toBe(200);
      for (const [endpoint, method, path, body] of requests) {
        const r = await call(method, path, body);
        const refused = r.status === 403 && errorCode(r) === 'ERR-AUTH-04';
        expect({ endpoint, method, refused }).toEqual({
          endpoint,
          method,
          refused: !canCall(endpoint, role),
        });
      }
    });

  it('answers 401 without a session and lets public endpoints through', async () => {
    const r = await call('GET', '/network');
    expect([r.status, errorCode(r)]).toEqual([401, 'ERR-AUTH-05']);
    expect((await call('GET', '/health')).body).toEqual({ status: 'ok' });
  });

  it('refuses a write without the security header (ERR-AUTH-06) and sends a correlation ID', async () => {
    const r = await call(
      'POST',
      '/auth/login',
      { login: 'sara.m', password: 'venzini-demo' },
      false,
    );
    expect([r.status, errorCode(r)]).toEqual([403, 'ERR-AUTH-06']);
    expect(r.headers.get('X-Correlation-Id')).toBeTruthy();
  });
});

describe('login (UC-01, FR-01, NFR-21)', () => {
  it('opens the home page of each role', async () => {
    for (const [role, home] of [
      ['manager', '/network'],
      ['dispatcher', '/resources'],
      ['admin', '/admin'],
    ] as const) {
      const r = await login(LOGINS[role]);
      expect(r.body.home).toBe(home);
      const me = MeResponse.parse((await call('GET', '/me')).body);
      expect(me.user.role).toBe(role);
    }
  });

  it('gives the same message for an unknown login and a wrong password', async () => {
    expect(errorCode(await login('nobody'))).toBe('ERR-AUTH-01');
    expect(errorCode(await login('sara.m', 'wrong-password'))).toBe('ERR-AUTH-01');
  });

  it('refuses a deactivated account and shows the minutes left on a locked one', async () => {
    expect(errorCode(await login('omar.b'))).toBe('ERR-AUTH-02');
    const locked = await login('rania.m');
    expect(errorCode(locked)).toBe('ERR-AUTH-03');
    expect(locked.body.error.message).toBe('Too many attempts. Try again in 12 minutes.');
  });

  it('locks an account after 5 failed attempts', async () => {
    // As on the API, the 5th answer is still ERR-AUTH-01: the lock is told from the next try on.
    for (let i = 0; i < 5; i++)
      expect(errorCode(await login('karim.b', 'bad-password'))).toBe('ERR-AUTH-01');
    expect(errorCode(await login('karim.b'))).toBe('ERR-AUTH-03');
  });

  it('ends the session on logout', async () => {
    await login('sara.m');
    expect((await call('POST', '/auth/logout')).status).toBe(204);
    expect((await call('GET', '/me')).status).toBe(401);
  });
});

describe('network, forecasts and totals (UC-03, UC-04)', () => {
  it('shows 20 stations with alerts and the station without data', async () => {
    await login('sara.m');
    const n = Network.parse((await call('GET', '/network')).body);
    expect(n.stations).toHaveLength(20);
    expect(n.kpis).toMatchObject({
      high_risk_stations: 3,
      tankers_available: 5,
      tankers_total: 6,
      plan_status: null,
    });
    expect(n.data_unavailable.map((d) => d.station_id)).toEqual(['ST017']);
  });

  it('gives the dispatcher warehouse totals only (D-17)', async () => {
    await login('karim.b');
    expect(errorCode(await call('GET', '/forecasts/totals?level=network&fuel=P95'))).toBe(
      'ERR-AUTH-04',
    );
    const r = await call('GET', '/forecasts/totals?level=warehouse&fuel=P95&warehouse=WH-RIV');
    expect(r.status).toBe(200);
    expect(r.body.groups.map((g: { warehouse_id: string }) => g.warehouse_id)).toEqual(['WH-RIV']);
    expect(r.body.excluded_count).toBe(0);
  });

  it('refuses a warehouse at network level with ERR-VAL-02, as the API (P5-T4)', async () => {
    await login('sara.m');
    const r = await call('GET', '/forecasts/totals?level=network&fuel=P95&warehouse=WH-RIV');
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({
      code: 'ERR-VAL-02',
      field: 'warehouse',
      message: 'Warehouse: is only allowed at warehouse level',
    });
  });
});

describe('resources and trips (UC-02, UC-10)', () => {
  it('saves a new version, warns about a tanker still on a trip, and shows who saved', async () => {
    await login('karim.b');
    const res = Resources.parse((await call('GET', `/resources/${DAY}`)).body);
    expect(res.tankers.find((t) => t.tanker_id === 'T-06')!.open_trip).toEqual({
      route_id: 'R-11',
      delivery_day: '2026-11-01',
    });
    const save = await call('PUT', `/resources/${DAY}`, {
      tankers: [{ tanker_id: 'T-06', available: true }],
      drivers: [],
      stock: [],
    });
    expect(save.body).toMatchObject({ resource_version_id: 'RV-0193', version_no: 4 });
    expect(save.body.warnings[0]).toMatchObject({
      code: 'WARN-RES-01',
      tanker_id: 'T-06',
      route_id: 'R-11',
    });
    expect((await call('GET', `/resources/${DAY}`)).body.updated_by.full_name).toBe('Karim B.');
  });

  it('refuses a locked day, a negative stock and an unchanged save', async () => {
    await login('karim.b');
    const locked = await call('PUT', '/resources/2026-11-01', {
      tankers: [{ tanker_id: 'T-01', available: false }],
      drivers: [],
      stock: [],
    });
    expect(locked.body.error.message).toBe(
      'The plan for 01 Nov 2026 is already decided. This data can no longer be changed.',
    );
    const negative = await call('PUT', `/resources/${DAY}`, {
      tankers: [],
      drivers: [],
      stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: -5 }],
    });
    expect([errorCode(negative), negative.body.error.field]).toEqual([
      'ERR-VAL-02',
      'stock[0].stock_l',
    ]);
    expect(
      errorCode(await call('PUT', `/resources/${DAY}`, { tankers: [], drivers: [], stock: [] })),
    ).toBe('ERR-VAL-02');
    expect((await call('GET', '/resources/2026-11-02')).status).toBe(404);
  });

  it.each([
    [
      'an unknown tanker',
      { tankers: [{ tanker_id: 'T-99', available: true }] },
      'tankers[0].tanker_id',
      'Tanker ID: must be an active tanker',
    ],
    [
      'an unknown warehouse',
      { stock: [{ warehouse_id: 'WH-XX', fuel_type_id: 'P95', stock_l: 1 }] },
      'stock[0].warehouse_id',
      'Warehouse ID: must be an active warehouse',
    ],
    [
      'an unknown fuel type',
      { stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'LPG', stock_l: 1 }] },
      'stock[0].fuel_type_id',
      'Fuel type ID: must be a fuel type',
    ],
    [
      'a duplicate tanker',
      {
        tankers: [
          { tanker_id: 'T-01', available: true },
          { tanker_id: 'T-01', available: false },
        ],
      },
      'tankers[1].tanker_id',
      'Tanker ID: must appear only once',
    ],
    [
      'a duplicate driver',
      {
        drivers: [
          { driver_id: 'D-01', available: true },
          { driver_id: 'D-01', available: true },
        ],
      },
      'drivers[1].driver_id',
      'Driver ID: must appear only once',
    ],
    [
      'a duplicate warehouse + fuel pair',
      {
        stock: [
          { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 1 },
          { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 2 },
        ],
      },
      'stock[1].warehouse_id',
      'Warehouse and fuel type: must appear only once',
    ],
    [
      'stock above the column limit',
      { stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 2_147_483_648 }] },
      'stock[0].stock_l',
      'Stock: must be 2,147,483,647 or less',
    ],
  ])('refuses %s with 400 ERR-VAL-02 like the API (P4-T2)', async (_, body, field, message) => {
    await login('karim.b');
    const res = await call('PUT', `/resources/${DAY}`, {
      tankers: [],
      drivers: [],
      stock: [],
      ...body,
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field, message });
  });

  it('records departure then return, with the gap; cancels only planned trips (FR-79, FR-84)', async () => {
    await login('karim.b');
    const dep = await call('PATCH', '/trips/R-09', { actual_departure: '2026-11-01T04:10:00Z' });
    expect(Trip.parse(dep.body).trip_status).toBe('departed');
    const bad = await call('PATCH', '/trips/R-09', { actual_return: '2026-11-01T03:00:00Z' });
    expect([errorCode(bad), bad.body.error.field]).toEqual(['ERR-VAL-02', 'actual_return']);
    const ret = await call('PATCH', '/trips/R-09', { actual_return: '2026-11-01T12:10:00Z' });
    expect(ret.body).toMatchObject({ trip_status: 'returned', time_gap_min: 20 });
    expect(
      errorCode(await call('PATCH', '/trips/R-11', { cancel: true, reason: 'Breakdown' })),
    ).toBe('ERR-VAL-04');
    expect(
      (await call('PATCH', '/trips/R-12', { cancel: true, reason: 'Tanker breakdown' })).body
        .trip_status,
    ).toBe('cancelled');
    const future = await call('PATCH', '/trips/R-12', { actual_departure: '2026-11-05T05:00:00Z' });
    expect(errorCode(future)).toBe('ERR-VAL-04');
  });

  // The status, code and field of API-06, API-07, API-08 and API-P3 are checked against the real API by
  // the shared table (@venzini/sample-data/parity, parity.test.ts); the API-P3 tests below check the list
  // content, as trips-list.e2e-spec.ts does on the real API (P4-T5).
  it('API-P3: 01 Nov lists its 6 trips by route ID with the FR-84 gap; page 1 of 50 by default', async () => {
    await login('sara.m');
    const list = TripList.parse((await call('GET', '/trips?day=2026-11-01')).body);
    expect([list.page, list.page_size, list.total]).toEqual([1, 50, 6]);
    expect(list.items.map((t) => t.route_id)).toEqual([
      'R-07',
      'R-08',
      'R-09',
      'R-10',
      'R-11',
      'R-12',
    ]);
    expect(list.items[0]).toMatchObject({ time_gap_min: 45, time_gap_pct: 9.4 });
  });

  it.each([
    ['page_size=1&page=1', 1, 1, ['R-07']],
    ['page_size=4&page=2 (the last page)', 2, 4, ['R-11', 'R-12']],
    ['page_size=4&page=3 (past the end)', 3, 4, []],
    ['page_size=200', 1, 200, ['R-07', 'R-08', 'R-09', 'R-10', 'R-11', 'R-12']],
  ])('API-P3 paging: %s', async (q, page, pageSize, ids) => {
    await login('karim.b');
    const list = TripList.parse(
      (await call('GET', `/trips?day=2026-11-01&${q.split(' ')[0]}`)).body,
    );
    expect([list.page, list.page_size, list.total]).toEqual([page, pageSize, 6]);
    expect(list.items.map((t) => t.route_id)).toEqual(ids);
  });

  it('API-P3: a day before its decision (03 Nov) has no trips', async () => {
    await login('karim.b');
    expect((await call('GET', `/trips?day=${DAY}`)).body).toEqual({
      items: [],
      page: 1,
      page_size: 50,
      total: 0,
    });
  });
});

describe('planner and approvals with the scripted outcomes (UC-05 to UC-07, SDD 7.2)', () => {
  async function generate() {
    await login('sara.m');
    expect((await call('GET', `/plans?day=${DAY}`)).status).toBe(404);
    const r = await call('POST', '/plans', { delivery_day: DAY });
    expect(r.status).toBe(201);
    return PlanView.parse(r.body);
  }
  const stopOf = (v: PlanView, station: string) =>
    v.routes.flatMap((r) => r.stops).find((s) => s.station_id === station)!;
  const routeOf = (v: PlanView, tanker: string, trip = 1) =>
    v.routes.find((r) => r.tanker_id === tanker && r.trip_no === trip)!;

  it('generates the optimal plan PL-2211 and refuses a day without resources', async () => {
    const plan = await generate();
    expect([plan.plan.plan_id, plan.routes.length, plan.comparison]).toEqual(['PL-2211', 6, null]);
    expect(errorCode(await call('POST', '/plans', { delivery_day: '2026-11-04' }))).toBe(
      'ERR-PLAN-02',
    );
  });

  it('API-08: a route of the generated plan, not decided yet, is 409 ERR-VAL-04 like the API (P4-T6)', async () => {
    const plan = await generate();
    await login('karim.b');
    const res = await call('PATCH', `/trips/${plan.routes[0]!.route_id}`, {
      actual_departure: '2026-11-01T05:00:00Z',
    });
    expect([res.status, errorCode(res), res.body.error.message]).toEqual([
      409,
      'ERR-VAL-04',
      'The plan for 03 Nov 2026 is already decided. This data can no longer be changed.',
    ]);
  });

  it('move ST012 to T-02 → overload blocks approval; Reset restores the optimal plan', async () => {
    const plan = await generate();
    const moved = PlanView.parse(
      (
        await call('POST', `/plans/${plan.plan.plan_id}/edits`, {
          kind: 'move',
          expected_version: 1,
          stop_id: stopOf(plan, 'ST012').stop_id,
          to_route_id: routeOf(plan, 'T-02').route_id,
          position: 2,
        })
      ).body,
    );
    expect([moved.plan.kind, moved.approval_blocked]).toEqual(['edited', true]);
    expect(moved.risks.find((r) => r.type === 'RISK-01')!.reason).toMatch(
      /^Tanker T-02 is overloaded/,
    );
    const blocked = await call(
      'POST',
      `/plans/${moved.plan.plan_id}/stops/${stopOf(moved, 'ST008').stop_id}/decision`,
      { decision: 'approve', expected_version: moved.plan.version },
    );
    expect(errorCode(blocked)).toBe('ERR-PLAN-04');
    expect(
      errorCode(
        await call('POST', `/plans/${moved.plan.plan_id}/decision`, {
          decision: 'approve_all',
          expected_version: moved.plan.version,
        }),
      ),
    ).toBe('ERR-PLAN-04');
    const reset = PlanView.parse(
      (
        await call('POST', `/plans/${moved.plan.plan_id}/edits`, {
          kind: 'reset',
          expected_version: moved.plan.version,
        })
      ).body,
    );
    expect([reset.plan.plan_id, reset.risks, reset.approval_blocked]).toEqual([
      'PL-2211',
      [],
      false,
    ]);
  });

  it('an edit keeps only the approvals it does not change; a reset too (D-23, P7)', async () => {
    const plan = await generate();
    let version = 1;
    for (const station of ['ST012', 'ST009']) {
      const res = await call(
        'POST',
        `/plans/PL-2211/stops/${stopOf(plan, station).stop_id}/decision`,
        { decision: 'approve', expected_version: version },
      );
      version = StopDecisionResponse.parse(res.body).plan.version;
    }
    const moved = PlanView.parse(
      (
        await call('POST', '/plans/PL-2211/edits', {
          kind: 'move',
          expected_version: version,
          stop_id: stopOf(plan, 'ST012').stop_id,
          to_route_id: routeOf(plan, 'T-02').route_id,
          position: 2,
        })
      ).body,
    );
    const decisions = (v: PlanView) => ['ST012', 'ST009'].map((s) => stopOf(v, s).decision_status);
    expect(decisions(moved)).toEqual(['pending', 'approved']);
    const reset = await call('POST', `/plans/${moved.plan.plan_id}/edits`, {
      kind: 'reset',
      expected_version: moved.plan.version,
    });
    expect(decisions(PlanView.parse(reset.body))).toEqual(['pending', 'approved']);
  });

  it('reorder on T-03 → RISK-04 medium; reorder on T-01 → no risk; stale version → ERR-API-03', async () => {
    const plan = await generate();
    const t03 = await call('POST', `/plans/PL-2211/edits`, {
      kind: 'reorder',
      expected_version: 1,
      stop_id: stopOf(plan, 'ST003').stop_id,
      position: 3,
    });
    expect(PlanView.parse(t03.body).risks.map((r) => `${r.type}:${r.severity}`)).toEqual([
      'RISK-04:medium',
    ]);
    expect(
      errorCode(
        await call('POST', `/plans/${t03.body.plan.plan_id}/edits`, {
          kind: 'reset',
          expected_version: 1,
        }),
      ),
    ).toBe('ERR-API-03');
    const reset = await call('POST', `/plans/${t03.body.plan.plan_id}/edits`, {
      kind: 'reset',
      expected_version: 2,
    });
    const t01 = await call('POST', `/plans/PL-2211/edits`, {
      kind: 'reorder',
      expected_version: reset.body.plan.version,
      stop_id: stopOf(plan, 'ST014').stop_id,
      position: 1,
    });
    expect([t01.body.plan.kind, t01.body.risks]).toEqual(['edited', []]);
  });

  it('refuses a move to another warehouse (WARN-EDIT-01) and a quantity above the limit (ERR-VAL-05a)', async () => {
    const plan = await generate();
    const other = await call('POST', '/plans/PL-2211/edits', {
      kind: 'move',
      expected_version: 1,
      stop_id: stopOf(plan, 'ST012').stop_id,
      to_route_id: routeOf(plan, 'T-03').route_id,
      position: 1,
    });
    expect([other.status, errorCode(other)]).toEqual([422, 'WARN-EDIT-01']);
    const stop = stopOf(plan, 'ST014');
    const limits = (await call('GET', `/plans/PL-2211/limits?stop=${stop.stop_id}&fuel=P95`)).body;
    expect(limits.binding_limit).toBe('tanker');
    const above = await call('POST', '/plans/PL-2211/edits', {
      kind: 'quantity',
      expected_version: 1,
      stop_id: stop.stop_id,
      fuel_type_id: 'P95',
      litres: limits.max_l + 1,
    });
    expect([errorCode(above), above.body.error.field]).toEqual(['ERR-VAL-05a', 'litres']);
    const ok = await call('POST', '/plans/PL-2211/edits', {
      kind: 'quantity',
      expected_version: 1,
      stop_id: stop.stop_id,
      fuel_type_id: 'P95',
      litres: limits.max_l,
    });
    expect(ok.status).toBe(200);
    expect(
      stopOf(PlanView.parse(ok.body), 'ST014').quantities.find((q) => q.fuel_type_id === 'P95')!
        .final_l,
    ).toBe(limits.max_l);
  });

  it('asks to confirm before a quantity edit replaces route edits (FR-59)', async () => {
    const plan = await generate();
    const r = await call('POST', '/plans/PL-2211/edits', {
      kind: 'reorder',
      expected_version: 1,
      stop_id: stopOf(plan, 'ST014').stop_id,
      position: 1,
    });
    const q = {
      kind: 'quantity',
      expected_version: 2,
      stop_id: stopOf(plan, 'ST012').stop_id,
      fuel_type_id: 'P95',
      litres: 100,
    };
    const ask = await call('POST', `/plans/${r.body.plan.plan_id}/edits`, q);
    expect([errorCode(ask), ask.body.error.field]).toEqual([
      'ERR-VAL-01',
      'confirm_replace_route_edits',
    ]);
    expect(
      (
        await call('POST', `/plans/${r.body.plan.plan_id}/edits`, {
          ...q,
          confirm_replace_route_edits: true,
        })
      ).status,
    ).toBe(200);
  });

  it('0 for every fuel lists the station with its reason, but never closes the day (FR-58, FR-71)', async () => {
    let plan = await generate();
    const zero = async (station: string) => {
      const { stop_id, quantities } = stopOf(plan, station);
      let last!: Awaited<ReturnType<typeof call>>;
      for (const { fuel_type_id } of quantities) {
        last = await call('POST', `/plans/${plan.plan.plan_id}/edits`, {
          kind: 'quantity',
          expected_version: plan.plan.version,
          stop_id,
          fuel_type_id,
          litres: 0,
        });
        if (last.status === 200) plan = PlanView.parse(last.body);
      }
      return last;
    };
    const fuels = stopOf(plan, 'ST014').quantities.length;
    expect((await zero('ST014')).status).toBe(200);
    expect(plan.unserved.filter((u) => u.station_id === 'ST014').map((u) => u.reason)).toEqual(
      Array.from({ length: fuels }, () => 'the manager set its quantity to 0'),
    );

    // Everything approved except one station.
    const [last, ...others] = plan.routes.flatMap((r) => r.stops);
    for (const s of others) {
      const res = await call('POST', `/plans/${plan.plan.plan_id}/stops/${s.stop_id}/decision`, {
        decision: 'approve',
        expected_version: plan.plan.version,
      });
      expect(res.status).toBe(200);
      plan.plan.version = res.body.plan.version;
    }
    const refused = await zero(last!.station_id);
    expect([refused.status, errorCode(refused), refused.body.error.field]).toEqual([
      400,
      'ERR-VAL-02',
      'litres',
    ]);
  });

  it('reject ST014 → re-plan serves ST019 and keeps unchanged approvals (FR-82, D-23)', async () => {
    const plan = await generate();
    const st009 = stopOf(plan, 'ST009');
    const approved = StopDecisionResponse.parse(
      (
        await call('POST', `/plans/PL-2211/stops/${st009.stop_id}/decision`, {
          decision: 'approve',
          expected_version: 1,
        })
      ).body,
    );
    expect(approved.plan.status).toBe('partly_decided');
    const rej = StopDecisionResponse.parse(
      (
        await call('POST', `/plans/PL-2211/stops/${stopOf(plan, 'ST014').stop_id}/decision`, {
          decision: 'reject',
          expected_version: approved.plan.version,
          note: 'Station closed for works.',
        })
      ).body,
    );
    expect(rej.replan).toMatchObject({
      previous_plan_id: 'PL-2211',
      not_dispatched: { station_id: 'ST014', risk_level: 'high' },
      newly_served: ['ST019'],
    });
    const now = PlanView.parse((await call('GET', `/plans?day=${DAY}`)).body);
    expect(stopOf(now, 'ST009').decision_status).toBe('approved');
    expect(rej.replan!.kept_approved).toEqual([stopOf(now, 'ST009').stop_id]);
    expect(rej.replan!.no_longer_served).toEqual([]);
  });

  it('API-15: the note is trimmed; nothing left is no note, as in the API (P7)', async () => {
    let plan = await generate();
    for (const [station, decision, note, stored] of [
      ['ST009', 'approve', '  Checked.\n', 'Checked.'],
      ['ST014', 'approve', ' \t ', null],
      ['ST012', 'reject', '   ', null],
    ] as const) {
      const { plan_id, version } = plan.plan;
      const res = await call(
        'POST',
        `/plans/${plan_id}/stops/${stopOf(plan, station).stop_id}/decision`,
        { decision, expected_version: version, note },
      );
      const [id] = StopDecisionResponse.parse(res.body).log_entry_ids;
      const entry = DecisionEntry.parse((await call('GET', `/decisions/${id}`)).body);
      expect(entry.note, station).toBe(stored);
      plan = PlanView.parse((await call('GET', `/plans?day=${DAY}`)).body);
    }
  });

  it('the log names every quantity edit in force, and the litres of the system (AI-07, P7)', async () => {
    let plan = await generate();
    const set = async (station: string, litres: number) => {
      const { stop_id, quantities } = stopOf(plan, station);
      const { fuel_type_id } = quantities[0]!;
      const { version: expected_version, plan_id } = plan.plan;
      const body = { kind: 'quantity', expected_version, stop_id, fuel_type_id, litres };
      const res = await call('POST', `/plans/${plan_id}/edits`, body);
      expect(res.status).toBe(200);
      plan = PlanView.parse(res.body);
    };
    const recommended = stopOf(plan, 'ST009').quantities[0]!.final_l;
    await set('ST009', 1_000);
    await set('ST014', 1_000);
    await set('ST009', 1_100); // replaces the first one
    const approved = await call(
      'POST',
      `/plans/${plan.plan.plan_id}/stops/${stopOf(plan, 'ST009').stop_id}/decision`,
      { decision: 'approve', expected_version: plan.plan.version, note: 'Checked.' },
    );
    const [id] = StopDecisionResponse.parse(approved.body).log_entry_ids;
    const entry = DecisionEntry.parse((await call('GET', `/decisions/${id}`)).body);
    expect([entry.was_edited, entry.plan_label, entry.note]).toEqual([
      true,
      'modified',
      'Checked.',
    ]);
    expect(entry.edits.map((e) => e.summary)).toEqual([
      expect.stringMatching(/^Set ST014 .* to 1,000 L\.$/),
      expect.stringMatching(/^Set ST009 .* to 1,100 L\.$/),
    ]);
    expect(entry.original_recommendation).toMatchObject({
      quantities: [
        { litres: recommended },
        ...stopOf(plan, 'ST009')
          .quantities.slice(1)
          .map(() => ({})),
      ],
    });
  });

  it('API-11: a new plan is refused once a delivery is decided, and every approval stays (SM-01, P6-T5)', async () => {
    const plan = await generate();
    const stop = stopOf(plan, 'ST009');
    await call('POST', `/plans/PL-2211/stops/${stop.stop_id}/decision`, {
      decision: 'approve',
      expected_version: 1,
    });
    // Newer resources do not change the refusal: the plan is decided on the version it was built from.
    await login('karim.b');
    const saved = await call('PUT', `/resources/${DAY}`, {
      tankers: [{ tanker_id: 'T-01', available: false }],
      drivers: [],
      stock: [],
    });
    expect(saved.status).toBe(200);
    await login('sara.m');
    const again = await call('POST', '/plans', { delivery_day: DAY });
    expect([again.status, again.body.error]).toEqual([
      409,
      {
        code: 'ERR-VAL-04',
        message:
          "Some deliveries for 03 Nov 2026 are already decided, so a new plan can't be generated.",
      },
    ]);
    const now = PlanView.parse((await call('GET', `/plans?day=${DAY}`)).body);
    expect([now.plan.plan_id, now.plan.status, now.plan.resources_changed]).toEqual([
      'PL-2211',
      'partly_decided',
      true,
    ]);
    expect(stopOf(now, 'ST009').decision_status).toBe('approved');
  });

  it('API-11: a draft and an edited plan give a new draft (SM-01)', async () => {
    const plan = await generate();
    const second = await call('POST', '/plans', { delivery_day: DAY });
    expect([second.status, second.body.plan.status]).toEqual([201, 'draft']);
    const view = PlanView.parse(second.body);
    const edited = await call('POST', `/plans/${view.plan.plan_id}/edits`, {
      kind: 'reorder',
      expected_version: 1,
      stop_id: stopOf(view, 'ST014').stop_id,
      position: 1,
    });
    expect(edited.body.plan.status).toBe('edited');
    const third = await call('POST', '/plans', { delivery_day: DAY });
    expect([third.status, third.body.plan.status]).toEqual([201, 'draft']);
    expect(new Set([plan.plan.plan_id, view.plan.plan_id, third.body.plan.plan_id]).size).toBe(3);
  });

  it('API-11: no stock at all names every warehouse (ERR-PLAN-01, FR-39)', async () => {
    await login('karim.b');
    const { stock } = (await call('GET', `/resources/${DAY}`)).body;
    await call('PUT', `/resources/${DAY}`, {
      tankers: [],
      drivers: [],
      stock: stock.map((s: object) => ({ ...s, stock_l: 0 })),
    });
    await login('sara.m');
    const res = await call('POST', '/plans', { delivery_day: DAY });
    expect([res.status, res.body.error.message]).toEqual([
      422,
      'No plan can be made: no fuel stock at any warehouse for 03 Nov 2026.',
    ]);
  });

  it('approve all → plan decided, one log entry per action plus one, resources locked, trips to record (FR-80, BR-30)', async () => {
    const plan = await generate();
    const before = DecisionList.parse((await call('GET', '/decisions?page_size=200')).body).total;
    const r = PlanDecisionResponse.parse(
      (
        await call('POST', '/plans/PL-2211/decision', {
          decision: 'approve_all',
          expected_version: 1,
        })
      ).body,
    );
    expect([r.plan.status, r.decided_actions, r.log_entry_ids.length, r.resources_locked]).toEqual([
      'decided',
      17,
      18,
      true,
    ]);
    const history = DecisionList.parse((await call('GET', '/decisions?page_size=200')).body);
    expect(history.total).toBe(before + 18);
    expect(history.items[0]!.manager.full_name).toBe('Sara M.');
    // The whole-plan entry has the same snapshot shape as the sample history (UI-07 detail).
    const planEntry = history.items.find((i) => i.scope === 'plan');
    const entry = DecisionEntry.parse(
      (await call('GET', `/decisions/${planEntry!.entry_id}`)).body,
    );
    expect(Object.keys(entry.final_version).sort(compareText)).toEqual([
      'plan_id',
      'routes',
      'stops',
      'total_litres',
    ]);
    expect(
      errorCode(
        await call('POST', '/plans/PL-2211/edits', {
          kind: 'reset',
          expected_version: r.plan.version,
        }),
      ),
    ).toBe('ERR-VAL-04');
    expect((await call('GET', `/trips?day=${DAY}`)).body.total).toBe(plan.routes.length);
    await login('karim.b');
    expect(
      errorCode(
        await call('PUT', `/resources/${DAY}`, {
          tankers: [{ tanker_id: 'T-01', available: false }],
          drivers: [],
          stock: [],
        }),
      ),
    ).toBe('ERR-VAL-04');
  });
});

describe('history and administration (UC-08, UC-09, UC-11)', () => {
  it('lists 30 past decisions newest first for every role, with filters', async () => {
    for (const who of ['sara.m', 'karim.b', 'nadia.a']) {
      await login(who);
      const list = DecisionList.parse((await call('GET', '/decisions')).body);
      expect(list.total).toBe(30);
    }
    const modified = DecisionList.parse((await call('GET', '/decisions?type=modified')).body);
    expect(modified.items.every((i) => i.plan_label === 'modified')).toBe(true);
    expect(errorCode(await call('GET', '/decisions?from=2026-11-02&to=2026-11-01'))).toBe(
      'ERR-VAL-02',
    );
  });

  it('finds an entry by the name of its station at the decision and today, as the API (P7)', async () => {
    await login('nadia.a');
    const total = async (q: string) =>
      DecisionList.parse((await call('GET', `/decisions?q=${encodeURIComponent(q)}`)).body).total;
    const { items } = DecisionList.parse((await call('GET', '/decisions?type=modified')).body);
    const { entry_id, station_id } = items[0]!;
    const entry = DecisionEntry.parse((await call('GET', `/decisions/${entry_id}`)).body);
    const { station_name } = entry.original_recommendation as { station_name: string };
    const before = await total(station_name);
    expect(before).toBeGreaterThan(0);
    const renamed = await call('PATCH', `/stations/${station_id}`, { name: 'Renamed Corner' });
    expect(renamed.status).toBe(200);
    expect([await total(station_name), await total('renamed corner')]).toEqual([before, before]);
    expect((await call('GET', `/decisions/${entry_id}`)).body).toEqual(entry);
  });

  it('creates a user who can then log in; refuses a duplicate login and self-deactivation', async () => {
    const admin = await login('nadia.a');
    const created = await call('POST', '/users', {
      full_name: 'Mehdi R.',
      login: 'mehdi.r',
      password: 'init-Passw0rd',
      role: 'dispatcher',
    });
    expect(created.status).toBe(201);
    expect(
      errorCode(
        await call('POST', '/users', {
          full_name: 'X',
          login: 'MEHDI.R',
          password: 'init-Passw0rd',
          role: 'admin',
        }),
      ),
    ).toBe('ERR-VAL-03');
    expect(
      errorCode(await call('PATCH', `/users/${admin.body.user.id}`, { status: 'inactive' })),
    ).toBe('ERR-VAL-07');
    // An empty box is "required" (ERR-VAL-01), with the field named.
    const empty = await call('POST', '/users', {
      full_name: ' ',
      login: 'someone',
      password: 'init-Passw0rd',
      role: 'dispatcher',
    });
    expect([errorCode(empty), empty.body.error.message]).toEqual([
      'ERR-VAL-01',
      'Full name is required.',
    ]);
    expect((await login('mehdi.r', 'init-Passw0rd')).body.home).toBe('/resources');
  });

  it('lets the manager add a station, which then appears on the map without data (FR-06)', async () => {
    await login('sara.m');
    const station = {
      station_id: 'ST021',
      name: 'Lac 2 Centre',
      latitude: 36.8421,
      longitude: 10.2731,
      region: 'Tunis North',
      window_open: '06:00',
      window_close: '18:00',
      tanks: [
        { fuel_type_id: 'P95', capacity_l: 30000, safety_stock_l: 6000, current_level_l: 14200 },
      ],
    };
    expect((await call('POST', '/stations', station)).status).toBe(201);
    expect(errorCode(await call('POST', '/stations', station))).toBe('ERR-VAL-03');
    const bad = await call('POST', '/stations', {
      ...station,
      station_id: 'ST022',
      tanks: [{ ...station.tanks[0], safety_stock_l: 40000 }],
    });
    expect(bad.body.error.field).toBe('tanks[0].safety_stock_l');
    const n = Network.parse((await call('GET', '/network')).body);
    expect(n.data_unavailable.map((d) => d.station_id)).toContain('ST021');
  });
});

describe('impossible calendar dates (LocalDate, SDD 5.3.2): 400 ERR-VAL-02 on every endpoint with a day', () => {
  const BAD = '2026-11-31';
  const requests: [EndpointId, Role, string, string, unknown?][] = [
    ['API-06', 'dispatcher', 'GET', `/resources/${BAD}`],
    ['API-07', 'dispatcher', 'PUT', `/resources/${BAD}`, { tankers: [], drivers: [], stock: [] }],
    ['API-P3', 'dispatcher', 'GET', `/trips?day=${BAD}`],
    ['API-09', 'manager', 'GET', `/network?day=${BAD}`],
    ['API-10', 'manager', 'GET', `/forecasts?station=ST014&fuel=DIESEL&ref_date=${BAD}`],
    ['API-11', 'manager', 'POST', '/plans', { delivery_day: BAD }],
    ['API-P2', 'manager', 'GET', `/plans?day=${BAD}`],
    ['API-17', 'manager', 'GET', `/decisions?from=${BAD}`],
    ['API-17', 'manager', 'GET', `/decisions?to=${BAD}`],
  ];

  it.each(requests)('%s as %s: %s %s', async (_id, role, method, path, body) => {
    expect((await login(LOGINS[role])).status).toBe(200);
    const res = await call(method, path, body);
    expect(res.status).toBe(400);
    expect(errorCode(res)).toBe('ERR-VAL-02');
  });
});
