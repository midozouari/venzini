// P6-T5: the parity table of the plan endpoints (API-11, API-12, API-P2), run like the Phase 4 table by the
// mock (apps/web/src/mocks/parity.test.ts) and by the real API (apps/api/test/api/mock-parity.e2e-spec.ts):
// same status, error code and field, in this order, once, from fresh data.
//
// Not in the table, because one side cannot reach them with requests alone: 429 (the mock has no rate limit) and
// 500. The 409 answers of a partly decided and of a decided day need a decision first: they are in phase-7.ts.
import type { ParityCaller, ParityCase } from './phase-4';

/**
 * The statuses both sides can return. API-07 is here only to prepare the ERR-PLAN-01 case, and API-08 for a trip
 * of the plan just made: no day of the fresh data has a plan that is not decided.
 */
export const PHASE_6_STATUSES = {
  'API-07': [200],
  'API-08': [409],
  'API-11': [201, 400, 401, 403, 422],
  'API-12': [200, 401, 403, 404],
  'API-P2': [200, 400, 401, 403, 404],
} as const;

const FIRST_DAY = '2026-11-03';
const LAST_DAY = '2026-11-09';
/** An allowed day without resources in the fixtures and the seed. */
const EMPTY_DAY = '2026-11-04';

const ok = { status: 200 };
const unauthenticated = { status: 401, code: 'ERR-AUTH-05' };
const forbidden = { status: 403, code: 'ERR-AUTH-04' };
const notFound = { status: 404, code: 'ERR-API-01' };
const invalid = { status: 400, code: 'ERR-VAL-02', field: 'delivery_day' };
const outside = {
  ...invalid,
  message: 'Delivery day: must be between 03 Nov 2026 and 09 Nov 2026',
};

const generate = (
  name: string,
  as: ParityCaller,
  body: unknown,
  expect: ParityCase['expect'],
  extra: Partial<ParityCase> = {},
): ParityCase => ({
  name,
  endpoint: 'API-11',
  as,
  method: 'POST',
  path: '/plans',
  body,
  expect,
  ...extra,
});

const read = (
  endpoint: 'API-12' | 'API-P2',
  name: string,
  as: ParityCaller,
  path: string,
  expect: ParityCase['expect'],
): ParityCase => ({ name, endpoint, as, method: 'GET', path, expect });

/** The plan generated above: the two sides number it differently. */
const thePlan = (name: string, as: ParityCaller, expect: ParityCase['expect']): ParityCase => ({
  ...read('API-12', name, as, '', expect),
  fromPlan: (view) => ({ path: `/plans/${view.plan.plan_id}` }),
});

const first = { delivery_day: FIRST_DAY };

export const PHASE_6_CASES: readonly ParityCase[] = [
  generate('no session', 'none', first, unauthenticated),
  generate('dispatcher', 'dispatcher', first, forbidden),
  generate('admin', 'admin', first, forbidden),
  generate(
    'no CSRF header',
    'manager',
    first,
    { status: 403, code: 'ERR-AUTH-06' },
    { csrf: false },
  ),
  generate('no day', 'manager', {}, { status: 400, code: 'ERR-VAL-01', field: 'delivery_day' }),
  generate('31 Nov is not a date', 'manager', { delivery_day: '2026-11-31' }, invalid),
  generate('the day before the first', 'manager', { delivery_day: '2026-11-02' }, outside),
  generate('the day after the last', 'manager', { delivery_day: '2026-11-10' }, outside),
  generate('a decided past day', 'manager', { delivery_day: '2026-11-01' }, outside),
  generate(
    'the last day, without resources',
    'manager',
    { delivery_day: LAST_DAY },
    {
      status: 422,
      code: 'ERR-PLAN-02',
      message: 'Resources for 09 Nov 2026 are not uploaded yet.',
    },
  ),
  {
    name: 'prepares a day without available tankers',
    endpoint: 'API-07',
    as: 'dispatcher',
    method: 'PUT',
    path: `/resources/${EMPTY_DAY}`,
    body: {
      tankers: [],
      drivers: [{ driver_id: 'D-01', available: true }],
      stock: [{ warehouse_id: 'WH-NOR', fuel_type_id: 'P95', stock_l: 50_000 }],
    },
    writes: true,
    expect: ok,
  },
  generate(
    'no tankers',
    'manager',
    { delivery_day: EMPTY_DAY },
    {
      status: 422,
      code: 'ERR-PLAN-01',
      message: 'No plan can be made: no tankers for 04 Nov 2026.',
    },
  ),
  generate('the first day', 'manager', first, { status: 201 }, { writes: true }),

  read('API-P2', 'no session', 'none', `/plans?day=${FIRST_DAY}`, unauthenticated),
  read('API-P2', 'dispatcher', 'dispatcher', `/plans?day=${FIRST_DAY}`, forbidden),
  read('API-P2', 'admin', 'admin', `/plans?day=${FIRST_DAY}`, forbidden),
  read('API-P2', 'the generated plan', 'manager', `/plans?day=${FIRST_DAY}`, ok),
  read('API-P2', 'a day without a plan', 'manager', `/plans?day=${LAST_DAY}`, notFound),
  read('API-P2', 'no day', 'manager', '/plans', { status: 400, code: 'ERR-VAL-01', field: 'day' }),
  read('API-P2', '30 Feb is not a date', 'manager', '/plans?day=2026-02-30', {
    status: 400,
    code: 'ERR-VAL-02',
    field: 'day',
  }),

  thePlan('no session', 'none', unauthenticated),
  thePlan('dispatcher', 'dispatcher', forbidden),
  thePlan('admin', 'admin', forbidden),
  thePlan('a plan', 'manager', ok),
  read('API-12', 'an unknown plan', 'manager', '/plans/PL-9999', notFound),
  {
    name: 'a trip of a plan not decided',
    endpoint: 'API-08',
    as: 'dispatcher',
    method: 'PATCH',
    path: '',
    fromPlan: (view) => ({
      path: `/trips/${view.routes[0]!.route_id}`,
      body: { actual_departure: '2026-11-01T05:00:00Z' },
    }),
    expect: { status: 409, code: 'ERR-VAL-04' },
  },
];
