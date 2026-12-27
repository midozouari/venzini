// P4-T6: one table of requests for the Phase 4 endpoints (API-06, API-07, API-08, API-P3), run by two
// runners: against the MSW mock (apps/web/src/mocks/parity.test.ts) and against the real API and
// PostgreSQL (apps/api/test/api/mock-parity.e2e-spec.ts). Both must give the same status, error code and
// error field, so the MVP screens keep working when the web app moves to the real server (SDD 7.1, 5.6).
//
// The cases run in this order, once, from fresh data (the mock's fixtures, the API's seed): a case marked
// `writes` changes data that later cases rely on. Future times use 2099, which stays in the future on both
// clocks (the mock's runs with real time; the API test's is fixed at 02 Nov 2026 08:00 Tunis time).
//
// To add an endpoint or a status, add its cases here and its statuses to PARITY_STATUSES; the guard test
// (phase-4.test.ts) fails while any endpoint lacks a case for a status it can return.
import type { PlanView } from '@venzini/contracts';

type Phase4Endpoint = 'API-06' | 'API-07' | 'API-08' | 'API-P3';
export type ParityEndpoint =
  | Phase4Endpoint
  | 'API-11'
  | 'API-12'
  | 'API-13'
  | 'API-14'
  | 'API-15'
  | 'API-16'
  | 'API-17'
  | 'API-18'
  | 'API-P2';
export type ParityCaller = 'none' | 'manager' | 'dispatcher' | 'admin';

export interface ParityCase {
  name: string;
  endpoint: ParityEndpoint;
  as: ParityCaller;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH';
  /** The path under /api/v1, query included. */
  path: string;
  body?: unknown;
  /**
   * Instead of `path` and `body`, for a request about the plan of the day: the two sides have other plans, with
   * other IDs. The runner reads the current plan of 03 Nov as the manager and passes it here (P7).
   */
  fromPlan?: (view: PlanView) => { path: string; body?: unknown };
  /** False to leave out the CSRF header X-Requested-With (sent by default). */
  csrf?: boolean;
  /** The request changes data on success. */
  writes?: boolean;
  /** `message` only where the reason matters (the same code and field can come from another rule). */
  expect: { status: number; code?: string; field?: string; message?: string };
}

/** Every status each endpoint can return (SDD 5.6.1, 5.6.3, 6.1.1); the guard test checks each has a case. */
export const PARITY_STATUSES: Record<Phase4Endpoint, number[]> = {
  'API-06': [200, 400, 401, 403, 404],
  'API-07': [200, 400, 401, 403, 409],
  'API-08': [200, 400, 401, 403, 404, 409],
  'API-P3': [200, 400, 401, 403],
};

const OPEN_DAY = '2026-11-03'; // planned, not decided: resources can change
const DECIDED_DAY = '2026-11-01'; // decided: resources locked, trips to record
const FUTURE = '2099-12-31T07:00:00Z'; // 31 Dec 2099 08:00 Tunis time (the contract takes UTC, Z)

const ok = { status: 200 };
const unauthenticated = { status: 401, code: 'ERR-AUTH-05' };
const forbidden = { status: 403, code: 'ERR-AUTH-04' };
const noCsrf = { status: 403, code: 'ERR-AUTH-06' };
const decided = { status: 409, code: 'ERR-VAL-04' };
const invalid = (field: string) => ({ status: 400, code: 'ERR-VAL-02', field });
const missing = (field: string) => ({ status: 400, code: 'ERR-VAL-01', field });

const save = (body: object) => ({ tankers: [], drivers: [], stock: [], ...body });

const read = (
  name: string,
  as: ParityCaller,
  day: string,
  expect: ParityCase['expect'],
): ParityCase => ({
  name,
  endpoint: 'API-06',
  as,
  method: 'GET',
  path: `/resources/${day}`,
  expect,
});

const API_06: ParityCase[] = [
  read('no session', 'none', OPEN_DAY, unauthenticated),
  read('admin', 'admin', OPEN_DAY, forbidden),
  read('manager', 'manager', OPEN_DAY, ok),
  read('dispatcher', 'dispatcher', OPEN_DAY, ok),
  read('a decided day is still readable', 'dispatcher', DECIDED_DAY, ok),
  read('31 Nov is not a date', 'dispatcher', '2026-11-31', invalid('day')),
  read('a day without resources', 'dispatcher', '2026-11-02', { status: 404, code: 'ERR-API-01' }),
];

const put = (
  name: string,
  as: ParityCaller,
  body: unknown,
  expect: ParityCase['expect'],
  extra: Partial<ParityCase> = {},
): ParityCase => ({
  name,
  endpoint: 'API-07',
  as,
  method: 'PUT',
  path: `/resources/${OPEN_DAY}`,
  body,
  expect,
  ...extra,
});

const T01_OFF = save({ tankers: [{ tanker_id: 'T-01', available: false }] });

const API_07: ParityCase[] = [
  put('no session', 'none', T01_OFF, unauthenticated),
  put('manager', 'manager', T01_OFF, forbidden),
  put('admin', 'admin', T01_OFF, forbidden),
  put('no CSRF header', 'dispatcher', T01_OFF, noCsrf, { csrf: false }),
  put('29 Feb 2026 is not a date', 'dispatcher', T01_OFF, invalid('day'), {
    path: '/resources/2026-02-29',
  }),
  put(
    'a negative stock',
    'dispatcher',
    save({ stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: -1 }] }),
    invalid('stock[0].stock_l'),
  ),
  put(
    'an unknown tanker',
    'dispatcher',
    save({ tankers: [{ tanker_id: 'T-99', available: true }] }),
    invalid('tankers[0].tanker_id'),
  ),
  put(
    'a duplicate driver',
    'dispatcher',
    save({
      drivers: [
        { driver_id: 'D-01', available: true },
        { driver_id: 'D-01', available: false },
      ],
    }),
    invalid('drivers[1].driver_id'),
  ),
  put('tankers is not a list', 'dispatcher', save({ tankers: 'all' }), invalid('tankers')),
  put('nothing changed', 'dispatcher', save({}), { status: 400, code: 'ERR-VAL-02' }),
  put('a decided day', 'dispatcher', T01_OFF, decided, { path: `/resources/${DECIDED_DAY}` }),
  put('a new version', 'dispatcher', T01_OFF, ok, { writes: true }),
];

const patch = (
  name: string,
  as: ParityCaller,
  routeId: string,
  body: unknown,
  expect: ParityCase['expect'],
  extra: Partial<ParityCase> = {},
): ParityCase => ({
  name,
  endpoint: 'API-08',
  as,
  method: 'PATCH',
  path: `/trips/${routeId}`,
  body,
  expect,
  ...extra,
});

const DEPART = { actual_departure: '2026-11-01T05:00:00Z' };

const API_08: ParityCase[] = [
  patch('no session', 'none', 'R-09', DEPART, unauthenticated),
  patch('manager', 'manager', 'R-09', DEPART, forbidden),
  patch('admin', 'admin', 'R-09', DEPART, forbidden),
  patch('no CSRF header', 'dispatcher', 'R-09', DEPART, noCsrf, { csrf: false }),
  patch('an unknown trip', 'dispatcher', 'R-99', DEPART, { status: 404, code: 'ERR-API-01' }),
  patch(
    'an unknown trip, bad body: body first',
    'dispatcher',
    'R-99',
    { cancel: false },
    invalid('cancel'),
  ),
  patch(
    'a reason of 201 characters',
    'dispatcher',
    'R-12',
    { cancel: true, reason: 'x'.repeat(201) },
    invalid('reason'),
  ),
  patch('a blank reason', 'dispatcher', 'R-12', { cancel: true, reason: '   ' }, missing('reason')),
  patch(
    'cancel with a time',
    'dispatcher',
    'R-12',
    { cancel: true, reason: 'x', ...DEPART },
    invalid('actual_departure'),
  ),
  patch(
    'a return alone on a planned trip',
    'dispatcher',
    'R-12',
    { actual_return: '2026-11-01T12:00:00Z' },
    missing('actual_departure'),
  ),
  patch(
    'a departure in the future',
    'dispatcher',
    'R-12',
    { actual_departure: FUTURE },
    { ...invalid('actual_departure'), message: "Actual departure: can't be in the future" },
  ),
  patch(
    'a return before the departure',
    'dispatcher',
    'R-11',
    { actual_return: '2026-11-01T00:00:00Z' },
    invalid('actual_return'),
  ),
  patch(
    'a return in the future',
    'dispatcher',
    'R-11',
    { actual_return: FUTURE },
    { ...invalid('actual_return'), message: "Actual return: can't be in the future" },
  ),
  patch('a trip of a plan not decided', 'dispatcher', 'R-01', DEPART, decided),
  patch('a returned trip is read-only', 'dispatcher', 'R-07', DEPART, decided),
  patch(
    'cancel a planned trip',
    'dispatcher',
    'R-12',
    { cancel: true, reason: 'Tanker breakdown' },
    ok,
    { writes: true },
  ),
  patch('a cancelled trip is read-only', 'dispatcher', 'R-12', DEPART, decided),
  patch('record a departure', 'dispatcher', 'R-09', DEPART, ok, { writes: true }),
  patch('record the return', 'dispatcher', 'R-09', { actual_return: '2026-11-01T13:00:00Z' }, ok, {
    writes: true,
  }),
  patch('a correction after the return', 'dispatcher', 'R-09', DEPART, decided),
];

const list = (
  name: string,
  as: ParityCaller,
  query: string,
  expect: ParityCase['expect'],
): ParityCase => ({
  name,
  endpoint: 'API-P3',
  as,
  method: 'GET',
  path: `/trips?${query}`,
  expect,
});

const API_P3: ParityCase[] = [
  list('no session', 'none', `day=${DECIDED_DAY}`, unauthenticated),
  list('admin', 'admin', `day=${DECIDED_DAY}`, forbidden),
  list('manager', 'manager', `day=${DECIDED_DAY}`, ok),
  list('dispatcher', 'dispatcher', `day=${DECIDED_DAY}`, ok),
  list('a day not decided: empty', 'dispatcher', `day=${OPEN_DAY}`, ok),
  list('no day', 'dispatcher', 'page=1', missing('day')),
  list('30 Feb is not a date', 'dispatcher', 'day=2026-02-30', invalid('day')),
  list('page 0', 'dispatcher', `day=${DECIDED_DAY}&page=0`, invalid('page')),
  list('page_size 0', 'dispatcher', `day=${DECIDED_DAY}&page_size=0`, invalid('page_size')),
  list('page_size 201', 'dispatcher', `day=${DECIDED_DAY}&page_size=201`, invalid('page_size')),
  list('page_size 200', 'dispatcher', `day=${DECIDED_DAY}&page_size=200`, ok),
];

export const PHASE_4_CASES: readonly ParityCase[] = [...API_06, ...API_07, ...API_08, ...API_P3];

interface ErrorAnswer {
  error?: { code?: string; field?: string; message?: string };
}

/** What both runners compare: the answer's status, error code and field (and message if the case has one). */
export function outcomeOf(c: ParityCase, status: number, body: unknown): ParityCase['expect'] {
  const error = (body as ErrorAnswer | null)?.error;
  return {
    status,
    code: error?.code,
    field: error?.field,
    ...(c.expect.message ? { message: error?.message } : {}),
  };
}

/** The case's expected outcome, in the same shape as outcomeOf. */
export const expectedOf = (c: ParityCase): ParityCase['expect'] => ({
  code: undefined,
  field: undefined,
  ...c.expect,
});
