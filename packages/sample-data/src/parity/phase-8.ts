// P8-T1: the ten endpoints the tables of Phases 4, 6 and 7 leave out, in the same form (see phase-4.ts): login,
// logout and session (API-01 to 03), users (04), stations (05), network (09), forecasts (10, 19), reference
// data (P1) and health (P4). With them all 23 endpoints give the same answers on the mock and on the API.
//
// Not in the table: 422 ERR-DATA-01 of API-10, which needs a fuel without any sales in the whole network; 429 and
// 5xx; and the risk of a new station, which the API forecasts from similar stations while the mock calculates
// nothing (SDD 7.1; docs/sdd-deviations.md).
import type { ParityCaller, ParityCase } from './phase-4';

/** The three from other tables are here only for the days before 01 Nov. */
type Phase8Endpoint =
  | 'API-06'
  | 'API-08'
  | 'API-P3'
  | 'API-01'
  | 'API-02'
  | 'API-03'
  | 'API-04'
  | 'API-05'
  | 'API-09'
  | 'API-10'
  | 'API-19'
  | 'API-P1'
  | 'API-P4';

/** Every status each endpoint can return, except 429 and 5xx; the guard test checks each has a case. */
export const PHASE_8_STATUSES: Record<Phase8Endpoint, number[]> = {
  'API-01': [200, 400, 401, 403],
  'API-02': [204, 401, 403],
  'API-03': [200, 401],
  'API-04': [200, 201, 400, 401, 403, 404],
  'API-05': [200, 201, 400, 401, 403, 404],
  'API-06': [200],
  'API-08': [409],
  'API-P3': [200],
  'API-09': [200, 400, 401, 403],
  'API-10': [200, 400, 401, 403, 404],
  'API-19': [200, 400, 401, 403, 404],
  'API-P1': [200, 401],
  'API-P4': [200],
};

/** Stands for the demo password, which the two sides do not share; each runner puts its own (withPassword). */
const RIGHT = '<demo password>';

/** The request body with the runner's demo password in place of the mark. */
export function withPassword(body: unknown, password: string): unknown {
  const isLogin = typeof body === 'object' && body !== null && 'password' in body;
  return isLogin && body.password === RIGHT ? { ...body, password } : body;
}

type Expect = ParityCase['expect'];
type Extra = Partial<ParityCase>;

const ok = { status: 200 };
const created = { status: 201 };
const unauthenticated = { status: 401, code: 'ERR-AUTH-05' };
const wrongLogin = { status: 401, code: 'ERR-AUTH-01' };
const forbidden = { status: 403, code: 'ERR-AUTH-04' };
const noCsrf = { status: 403, code: 'ERR-AUTH-06' };
const notFound = { status: 404, code: 'ERR-API-01' };
const invalid = (field?: string, message?: string): Expect => ({
  status: 400,
  code: 'ERR-VAL-02',
  ...(field ? { field } : {}),
  ...(message ? { message } : {}),
});
const missing = (field: string) => ({ status: 400, code: 'ERR-VAL-01', field });
const nul = (field: string, label: string) =>
  invalid(field, `${label}: contains a character that is not allowed`);

const SARA = '6b2adf3c-0622-4f07-9927-a04eb3a10060';
const KARIM = '5bcadd06-e665-45ec-98b7-475c245cb533';
const NADIA = 'd02369b1-a2ba-489c-93b9-08aceb396d41';
const YOUSSEF = 'e2fa1c9a-f4a0-48dc-8d72-177e4d7d87e6';
const OMAR = '595230f3-e8f2-4a96-8d22-e60c0683397c';
const NOBODY = '00000000-0000-4000-8000-000000000000';
const NEW_PASSWORD = 'parity-new-password';

const login = (name: string, body: unknown, expect: Expect, extra: Extra = {}): ParityCase => ({
  name,
  endpoint: 'API-01',
  as: 'none',
  method: 'POST',
  path: '/auth/login',
  body,
  expect,
  ...extra,
});

/** Five wrong passwords, the 6th try refused (NFR-21). */
const lockout = (who: string, typed: string): ParityCase[] => [
  ...[1, 2, 3, 4, 5].map((n) =>
    login(`${who}, wrong password ${n} of 5`, { login: typed, password: 'wrong' }, wrongLogin),
  ),
  login(
    `${who} is locked, even with the right password`,
    { login: typed, password: RIGHT },
    { status: 401, code: 'ERR-AUTH-03', message: 'Too many attempts. Try again in 15 minutes.' },
  ),
];

const API_01: ParityCase[] = [
  login('no CSRF header', { login: 'sara.m', password: RIGHT }, noCsrf, { csrf: false }),
  login('no login', { password: RIGHT }, missing('login')),
  login('no password', { login: 'sara.m' }, missing('password')),
  login('an empty password', { login: 'sara.m', password: '' }, missing('password')),
  login('a login of 2 characters', { login: 'ab', password: RIGHT }, invalid('login')),
  login('a login of 41 characters', { login: 'x'.repeat(41), password: RIGHT }, invalid('login')),
  login(
    'a password of 201 characters',
    { login: 'sara.m', password: 'x'.repeat(201) },
    invalid('password'),
  ),
  login('a login that is a number', { login: 12345, password: RIGHT }, invalid('login')),
  login('an extra field', { login: 'sara.m', password: RIGHT, role: 'admin' }, invalid('role')),
  login('a NUL in the login', { login: 'sara.m\0', password: RIGHT }, nul('login', 'Login')),
  login(
    'a NUL in the password',
    { login: 'sara.m', password: 'a\0b' },
    nul('password', 'Password'),
  ),
  login('a wrong password', { login: 'sara.m', password: 'wrong' }, wrongLogin),
  login('spaces around the login', { login: ' sara.m ', password: RIGHT }, wrongLogin),
  login(
    'an inactive account',
    { login: 'omar.b', password: RIGHT },
    {
      status: 401,
      code: 'ERR-AUTH-02',
    },
  ),
  login('an inactive account, wrong password', { login: 'omar.b', password: 'wrong' }, wrongLogin),
  login(
    'a locked account',
    { login: 'rania.m', password: RIGHT },
    {
      status: 401,
      code: 'ERR-AUTH-03',
    },
  ),
  login('the manager', { login: 'sara.m', password: RIGHT }, ok, {
    content: {
      user: { id: SARA, full_name: 'Sara M.', role: 'manager' },
      home: '/network',
      idle_timeout_min: 30,
    },
  }),
  login('capital letters in the login', { login: 'KARIM.B', password: RIGHT }, ok, {
    content: { user: { id: KARIM } },
  }),
  ...lockout('an unknown login', 'nobody.x'),
  ...lockout('a known login', 'leila.k'),
];

const me = (name: string, as: ParityCaller, expect: Expect, content?: object): ParityCase => ({
  name,
  endpoint: 'API-03',
  as,
  method: 'GET',
  path: '/me',
  expect,
  ...(content ? { content: content as Record<string, unknown> } : {}),
});

const API_03: ParityCase[] = [
  me('no session', 'none', unauthenticated),
  me('manager', 'manager', ok, { user: { id: SARA }, can: { decide: true, manage_users: false } }),
  me('dispatcher', 'dispatcher', ok, { user: { id: KARIM }, can: { save_resources: true } }),
  me('admin', 'admin', ok, { user: { id: NADIA }, pages: ['users', 'stations', 'history'] }),
];

const users = (
  name: string,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body: unknown,
  expect: Expect,
  extra: Extra = {},
): ParityCase => ({
  name,
  endpoint: 'API-04',
  as: 'admin',
  method,
  path: `/users${path}`,
  ...(body === undefined ? {} : { body }),
  expect,
  ...extra,
});

const newUser = (changes: object = {}) => ({
  full_name: 'Parity User',
  login: 'parity.user',
  password: NEW_PASSWORD,
  role: 'dispatcher',
  ...changes,
});
const addUser = (name: string, changes: object, expect: Expect, extra: Extra = {}) =>
  users(`add: ${name}`, 'POST', '', newUser(changes), expect, extra);
const editUser = (name: string, id: string, body: unknown, expect: Expect, extra: Extra = {}) =>
  users(`edit: ${name}`, 'PATCH', `/${id}`, body, expect, extra);
const selfOrLast = (field: string) => ({ status: 400, code: 'ERR-VAL-07', field });

const API_04: ParityCase[] = [
  users('list: no session', 'GET', '', undefined, unauthenticated, { as: 'none' }),
  users('list: manager', 'GET', '', undefined, forbidden, { as: 'manager' }),
  users('list: dispatcher', 'GET', '', undefined, forbidden, { as: 'dispatcher' }),
  users('list: by name', 'GET', '', undefined, ok, {
    content: {
      page: 1,
      page_size: 50,
      total: 7,
      items: ['karim.b', 'leila.k', 'nadia.a', 'omar.b', 'rania.m', 'sara.m', 'youssef.t'].map(
        (l) => ({ login: l }),
      ),
    },
  }),
  users('list: the second page', 'GET', '?page=2&page_size=5', undefined, ok, {
    content: { page: 2, total: 7, items: [{ login: 'sara.m' }, { login: 'youssef.t' }] },
  }),
  users('list: a page after the last', 'GET', '?page=9', undefined, ok, {
    content: { items: [], total: 7 },
  }),
  users('list: page 0', 'GET', '?page=0', undefined, invalid('page')),
  users('list: page_size 201', 'GET', '?page_size=201', undefined, invalid('page_size')),

  addUser('no session', {}, unauthenticated, { as: 'none' }),
  addUser('manager', {}, forbidden, { as: 'manager' }),
  addUser('dispatcher', {}, forbidden, { as: 'dispatcher' }),
  addUser('no CSRF header', {}, noCsrf, { csrf: false }),
  addUser('no name', { full_name: undefined }, missing('full_name')),
  addUser('a blank name', { full_name: '   ' }, missing('full_name')),
  addUser('a name of 81 characters', { full_name: 'x'.repeat(81) }, invalid('full_name')),
  addUser('a login of 2 characters', { login: 'ab' }, invalid('login')),
  addUser('a password of 9 characters', { password: 'x'.repeat(9) }, invalid('password')),
  addUser('an unknown role', { role: 'driver' }, invalid('role')),
  addUser('an extra field', { status: 'inactive' }, invalid('status')),
  addUser('a NUL in the name', { full_name: 'a\0b' }, nul('full_name', 'Full name')),
  addUser('a NUL in the login', { login: 'ab\0cd' }, nul('login', 'Login')),
  addUser('a NUL in the password', { password: 'parity\0password' }, nul('password', 'Password')),
  addUser(
    'a login in use, in capitals',
    { login: 'SARA.M' },
    {
      status: 400,
      code: 'ERR-VAL-03',
      field: 'login',
    },
  ),
  addUser(
    'a new account, trimmed',
    { full_name: ' Parity User ', login: ' parity.user ' },
    created,
    {
      writes: true,
      content: {
        full_name: 'Parity User',
        login: 'parity.user',
        role: 'dispatcher',
        status: 'active',
      },
    },
  ),
  addUser('the same login again', {}, { status: 400, code: 'ERR-VAL-03', field: 'login' }),

  editUser('no session', YOUSSEF, { full_name: 'X' }, unauthenticated, { as: 'none' }),
  editUser('manager', YOUSSEF, { full_name: 'X' }, forbidden, { as: 'manager' }),
  editUser('dispatcher', YOUSSEF, { full_name: 'X' }, forbidden, { as: 'dispatcher' }),
  editUser('no CSRF header', YOUSSEF, { full_name: 'X' }, noCsrf, { csrf: false }),
  editUser('an unknown account', NOBODY, { full_name: 'X' }, notFound),
  editUser('an ID that is no user ID', 'sara.m', { full_name: 'X' }, notFound),
  editUser('an unknown account, bad body: body first', NOBODY, { role: 'x' }, invalid('role')),
  editUser('nothing to change', YOUSSEF, {}, invalid()),
  editUser('the login cannot change', YOUSSEF, { login: 'new.login' }, invalid('login')),
  editUser('a NUL in the name', YOUSSEF, { full_name: '\0' }, nul('full_name', 'Full name')),
  editUser(
    'a NUL in the password',
    YOUSSEF,
    { password: 'parity\0password' },
    nul('password', 'Password'),
  ),
  editUser('oneself, inactive', NADIA, { status: 'inactive' }, selfOrLast('status')),
  editUser('the last admin, another role', NADIA, { role: 'manager' }, selfOrLast('role')),
  editUser('a new name', YOUSSEF, { full_name: 'Youssef Parity' }, ok, {
    writes: true,
    content: { id: YOUSSEF, full_name: 'Youssef Parity', role: 'manager', status: 'active' },
  }),
  editUser('the same name again', YOUSSEF, { full_name: 'Youssef Parity' }, ok),
  editUser('active again', OMAR, { status: 'active' }, ok, {
    writes: true,
    content: { status: 'active' },
  }),
  login('an account made active again', { login: 'omar.b', password: RIGHT }, ok),
  editUser('a new password', YOUSSEF, { password: NEW_PASSWORD }, ok, { writes: true }),
  login('the old password', { login: 'youssef.t', password: RIGHT }, wrongLogin),
  login('the new password', { login: 'youssef.t', password: NEW_PASSWORD }, ok),
];

const stations = (
  name: string,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body: unknown,
  expect: Expect,
  extra: Extra = {},
): ParityCase => ({
  name,
  endpoint: 'API-05',
  as: 'manager',
  method,
  path: `/stations${path}`,
  ...(body === undefined ? {} : { body }),
  expect,
  ...extra,
});

const P95 = {
  fuel_type_id: 'P95',
  capacity_l: 30_000,
  safety_stock_l: 6_000,
  current_level_l: 14_200,
};
const DIESEL = { ...P95, fuel_type_id: 'DIESEL', capacity_l: 40_000 };
const newStation = (changes: object = {}) => ({
  station_id: 'ST050',
  name: 'Parity Station',
  latitude: 36.8421,
  longitude: 10.2731,
  region: 'Tunis North',
  window_open: '06:00',
  window_close: '18:00',
  tanks: [P95],
  ...changes,
});
const addStation = (name: string, changes: object, expect: Expect, extra: Extra = {}) =>
  stations(`add: ${name}`, 'POST', '', newStation(changes), expect, extra);
const editStation = (name: string, id: string, body: unknown, expect: Expect, extra: Extra = {}) =>
  stations(`edit: ${name}`, 'PATCH', `/${id}`, body, expect, extra);
const tank = (changes: object) => ({ tanks: [{ ...P95, ...changes }] });
const byId = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    station_id: `ST${String(from + i).padStart(3, '0')}`,
  }));

const API_05: ParityCase[] = [
  stations('list: no session', 'GET', '', undefined, unauthenticated, { as: 'none' }),
  stations('list: dispatcher', 'GET', '', undefined, forbidden, { as: 'dispatcher' }),
  stations('list: admin', 'GET', '', undefined, ok, { as: 'admin', content: { total: 20 } }),
  stations('list: by ID', 'GET', '', undefined, ok, { content: { total: 20, items: byId(1, 20) } }),
  stations('list: the second page', 'GET', '?page=2&page_size=6', undefined, ok, {
    content: { items: byId(7, 12) },
  }),
  stations('list: the inactive ones', 'GET', '?status=inactive', undefined, ok, {
    content: { items: [], total: 0 },
  }),
  stations('list: an unknown status', 'GET', '?status=closed', undefined, invalid('status')),
  stations('list: page_size 0', 'GET', '?page_size=0', undefined, invalid('page_size')),

  addStation('no session', {}, unauthenticated, { as: 'none' }),
  addStation('dispatcher', {}, forbidden, { as: 'dispatcher' }),
  addStation('no CSRF header', {}, noCsrf, { csrf: false }),
  addStation('no ID', { station_id: undefined }, missing('station_id')),
  addStation('an ID in small letters', { station_id: 'st050' }, invalid('station_id')),
  addStation('a NUL in the ID', { station_id: 'ST\0' }, invalid('station_id')),
  addStation('a NUL in the name', { name: 'a\0b' }, nul('name', 'Name')),
  addStation('a NUL in the region', { region: 'a\0b' }, nul('region', 'Region')),
  addStation(
    'a NUL in the fuel type',
    tank({ fuel_type_id: 'P95\0' }),
    nul('tanks[0].fuel_type_id', 'Fuel type ID'),
  ),
  addStation('a latitude above 90', { latitude: 90.1 }, invalid('latitude')),
  addStation('a longitude below -180', { longitude: -180.1 }, invalid('longitude')),
  addStation('no such time', { window_open: '24:00' }, invalid('window_open')),
  addStation('closes before it opens', { window_close: '05:00' }, invalid('window_close')),
  addStation('no tank', { tanks: [] }, invalid('tanks')),
  addStation('the same fuel twice', { tanks: [P95, P95] }, invalid('tanks[1].fuel_type_id')),
  addStation('a capacity of 0', tank({ capacity_l: 0 }), invalid('tanks[0].capacity_l')),
  addStation(
    'a safety stock above the capacity',
    tank({ safety_stock_l: 30_000 }),
    invalid('tanks[0].safety_stock_l'),
  ),
  addStation(
    'a level above the capacity',
    tank({ current_level_l: 30_001 }),
    invalid('tanks[0].current_level_l'),
  ),
  addStation(
    'an unknown fuel type',
    tank({ fuel_type_id: 'LPG' }),
    invalid('tanks[0].fuel_type_id'),
  ),
  addStation(
    'an ID in use',
    { station_id: 'ST001' },
    {
      status: 400,
      code: 'ERR-VAL-03',
      field: 'station_id',
    },
  ),
  addStation(
    'an ID in use, unknown fuel: the ID first',
    { station_id: 'ST001', ...tank({ fuel_type_id: 'LPG' }) },
    { status: 400, code: 'ERR-VAL-03', field: 'station_id' },
  ),
  addStation(
    'a new station: closest warehouse, 6 decimals, tanks in fuel order',
    { latitude: 36.88000049, longitude: 10.21600051, tanks: [DIESEL, P95] },
    created,
    {
      writes: true,
      content: {
        station_id: 'ST050',
        latitude: 36.88,
        longitude: 10.216001,
        serving_warehouse_id: 'WH-NOR',
        status: 'active',
        tanks: [P95, DIESEL],
      },
    },
  ),

  editStation('no session', 'ST001', { name: 'X' }, unauthenticated, { as: 'none' }),
  editStation('dispatcher', 'ST001', { name: 'X' }, forbidden, { as: 'dispatcher' }),
  editStation('no CSRF header', 'ST001', { name: 'X' }, noCsrf, { csrf: false }),
  editStation('an unknown station', 'ST999', { name: 'X' }, notFound),
  editStation('an unknown station, bad body: body first', 'ST999', { name: '' }, missing('name')),
  editStation('nothing to change', 'ST001', {}, invalid()),
  editStation('the ID cannot change', 'ST001', { station_id: 'ST051' }, invalid('station_id')),
  editStation('a NUL in the name', 'ST001', { name: '\0' }, nul('name', 'Name')),
  editStation('a NUL in the region', 'ST001', { region: 'a\0b' }, nul('region', 'Region')),
  editStation(
    'closes before the stored opening',
    'ST001',
    { window_close: '00:01' },
    invalid('window_close'),
  ),
  editStation(
    'an unknown fuel type',
    'ST001',
    tank({ fuel_type_id: 'LPG' }),
    invalid('tanks[0].fuel_type_id'),
  ),
  editStation('a new name, by the admin', 'ST001', { name: 'Parity Centre' }, ok, {
    as: 'admin',
    writes: true,
    content: { station_id: 'ST001', name: 'Parity Centre', serving_warehouse_id: 'WH-NOR' },
  }),
  editStation('one tank: the other stays', 'ST001', { tanks: [P95] }, ok, {
    writes: true,
    content: { tanks: [P95, { fuel_type_id: 'DIESEL', current_level_l: 9403 }] },
  }),
  editStation(
    'moved next to another warehouse',
    'ST050',
    { latitude: 36.69, longitude: 10.271 },
    ok,
    {
      writes: true,
      content: { serving_warehouse_id: 'WH-SUD' },
    },
  ),
  editStation('inactive', 'ST050', { status: 'inactive' }, ok, {
    writes: true,
    content: { status: 'inactive', serving_warehouse_id: 'WH-SUD' },
  }),
];

const network = (
  name: string,
  as: ParityCaller,
  query: string,
  expect: Expect,
  content?: Record<string, unknown>,
): ParityCase => ({
  name,
  endpoint: 'API-09',
  as,
  method: 'GET',
  path: `/network${query}`,
  expect,
  ...(content ? { content } : {}),
});

const NO_LEVEL = { station_id: 'ST017', code: 'ERR-DATA-01', reason: 'No tank level' };

/** A day of the decision history, before 01 Nov. */
const PAST = '2026-10-30';
const resources = (name: string, day: string, openTrip: object | null): ParityCase => ({
  name,
  endpoint: 'API-06',
  as: 'dispatcher',
  method: 'GET',
  path: `/resources/${day}`,
  expect: ok,
  content: {
    delivery_day: day,
    tankers: ['T-01', 'T-02', 'T-03', 'T-04', 'T-05', 'T-06'].map((tanker_id) => ({
      tanker_id,
      ...(tanker_id === 'T-06' ? { open_trip: openTrip } : {}),
    })),
  },
});

const pastTrip = (name: string, routeId: string): ParityCase => ({
  name,
  endpoint: 'API-08',
  as: 'dispatcher',
  method: 'PATCH',
  path: `/trips/${routeId}`,
  body: { actual_departure: '2026-10-29T05:00:00Z' },
  expect: { status: 409, code: 'ERR-VAL-04' },
});

/** The trips and the resources of the days before 01 Nov: the mock takes them from the seed's data set. */
const PAST_DAYS: ParityCase[] = [
  resources('the open trip of 01 Nov, shown on 03 Nov', '2026-11-03', {
    route_id: 'R-11',
    delivery_day: '2026-11-01',
  }),
  resources('a past day, without the open trip of a later day', PAST, null),
  {
    name: 'the trips of a past day: the current plan only',
    endpoint: 'API-P3',
    as: 'dispatcher',
    method: 'GET',
    path: '/trips?day=2026-10-29',
    expect: ok,
    content: { total: 1, items: [{ route_id: 'R-35', trip_status: 'returned' }] },
  },
  pastTrip('a returned trip of a past day', 'R-35'),
  pastTrip('a route of a replaced past plan (QA-P4-01)', 'R-34'),
  pastTrip('a route whose delivery was rejected', 'R-17'),
];

// Read before the station cases: it shows the network of the seed, then after them the changes.
const API_09: ParityCase[] = [
  network('no session', 'none', '', unauthenticated),
  network('dispatcher', 'dispatcher', '', forbidden),
  network('admin', 'admin', '', forbidden),
  network('30 Feb is not a date', 'manager', '?day=2026-02-30', invalid('day')),
  network('the first day', 'manager', '', ok, {
    delivery_day: '2026-11-03',
    as_of: '2026-11-02T07:00:00.000Z',
    kpis: {
      high_risk_stations: 3,
      tankers_available: 5,
      tankers_total: 6,
      plan_status: null,
    },
    stations: byId(1, 20),
    data_unavailable: [NO_LEVEL],
  }),
  network('a past day: its plan is decided', 'manager', `?day=${PAST}`, ok, {
    kpis: { tankers_total: 6, plan_status: 'decided' },
  }),
  network('a day without resources', 'manager', '?day=2026-11-08', ok, {
    delivery_day: '2026-11-08',
    kpis: { tankers_available: 0, tankers_total: 6, warehouse_stock: [], plan_status: null },
  }),
];

const API_09_AFTER: ParityCase[] = [
  stations(
    'add: a station with one fuel',
    'POST',
    '',
    newStation({ station_id: 'ST051' }),
    created,
    {
      writes: true,
    },
  ),
  network('a new station, one renamed, one inactive', 'manager', '', ok, {
    stations: [
      {
        station_id: 'ST001',
        name: 'Parity Centre',
        tanks: [{ current_level_l: 14_200, level_pct: 47 }, {}],
      },
      ...byId(2, 20),
      { station_id: 'ST051', serving_warehouse_id: 'WH-RIV' },
    ],
  }),
];

const forecast = (
  name: string,
  as: ParityCaller,
  query: string,
  expect: Expect,
  content?: Record<string, unknown>,
): ParityCase => ({
  name,
  endpoint: 'API-10',
  as,
  method: 'GET',
  path: `/forecasts?${query}`,
  expect,
  ...(content ? { content } : {}),
});

const ST001 = 'station=ST001&fuel=P95';

const API_10: ParityCase[] = [
  forecast('no session', 'none', ST001, unauthenticated),
  forecast('dispatcher', 'dispatcher', ST001, forbidden),
  forecast('admin', 'admin', ST001, forbidden),
  forecast('no station', 'manager', 'fuel=P95', missing('station')),
  forecast('no fuel', 'manager', 'station=ST001', missing('fuel')),
  forecast('a station in small letters', 'manager', 'station=st001&fuel=P95', invalid('station')),
  forecast('a NUL in the station', 'manager', 'station=ST%00&fuel=P95', invalid('station')),
  forecast('a NUL in the fuel', 'manager', 'station=ST001&fuel=P%00', invalid('fuel')),
  forecast('31 Nov is not a date', 'manager', `${ST001}&ref_date=2026-11-31`, invalid('ref_date')),
  forecast(
    'a date after the latest sales',
    'manager',
    `${ST001}&ref_date=2026-11-03`,
    invalid('ref_date', "Reference date: can't be after 02 Nov 2026"),
  ),
  forecast(
    'a date more than 364 days back',
    'manager',
    `${ST001}&ref_date=2025-11-02`,
    invalid('ref_date', "Reference date: can't be before 03 Nov 2025"),
  ),
  forecast('an unknown station', 'manager', 'station=ST999&fuel=P95', notFound),
  forecast('an unknown fuel', 'manager', 'station=ST001&fuel=LPG', notFound),
  forecast('a station and its fuel', 'manager', ST001, ok, {
    station_id: 'ST001',
    fuel_type_id: 'P95',
    reference_date: '2026-11-02',
    status: 'ok',
    daily: [3, 4, 5, 6, 7, 8, 9].map((d) => ({ date: `2026-11-0${d}` })),
  }),
  forecast('the latest date, given', 'manager', `${ST001}&ref_date=2026-11-02`, ok),
];

const totals = (
  name: string,
  as: ParityCaller,
  query: string,
  expect: Expect,
  content?: Record<string, unknown>,
): ParityCase => ({
  name,
  endpoint: 'API-19',
  as,
  method: 'GET',
  path: `/forecasts/totals?${query}`,
  expect,
  ...(content ? { content } : {}),
});

const API_19: ParityCase[] = [
  totals('no session', 'none', 'level=warehouse&fuel=P95', unauthenticated),
  totals('admin', 'admin', 'level=warehouse&fuel=P95', forbidden),
  totals('the network, for a dispatcher', 'dispatcher', 'level=network&fuel=P95', forbidden),
  totals('no level', 'manager', 'fuel=P95', invalid('level')),
  totals('an unknown level', 'manager', 'level=region&fuel=P95', invalid('level')),
  totals('no fuel', 'manager', 'level=network', missing('fuel')),
  totals('a NUL in the fuel', 'manager', 'level=network&fuel=P%00', invalid('fuel')),
  totals(
    'a NUL in the warehouse',
    'manager',
    'level=warehouse&fuel=P95&warehouse=WH%00',
    invalid('warehouse'),
  ),
  totals(
    'one warehouse at network level',
    'manager',
    'level=network&fuel=P95&warehouse=WH-NOR',
    invalid('warehouse'),
  ),
  totals('an unknown fuel', 'manager', 'level=network&fuel=LPG', notFound),
  totals('an unknown warehouse', 'manager', 'level=warehouse&fuel=P95&warehouse=WH-X', notFound),
  totals('the network', 'manager', 'level=network&fuel=P95', ok, {
    reference_date: '2026-11-02',
    groups: [{ warehouse_id: null }],
  }),
  totals('each warehouse, for a dispatcher', 'dispatcher', 'level=warehouse&fuel=DIESEL', ok, {
    groups: ['WH-NOR', 'WH-RIV', 'WH-SUD'].map((w) => ({ warehouse_id: w })),
    excluded: [],
  }),
  totals('one warehouse', 'manager', 'level=warehouse&fuel=P95&warehouse=WH-SUD', ok, {
    groups: [{ warehouse_id: 'WH-SUD' }],
  }),
];

const reference = (name: string, as: ParityCaller, expect: Expect): ParityCase => ({
  name,
  endpoint: 'API-P1',
  as,
  method: 'GET',
  path: '/reference',
  expect,
  ...(expect.status === 200
    ? {
        content: {
          regions: ['Tunis Centre', 'Tunis North', 'Tunis South'],
          fuel_types: [
            { fuel_type_id: 'P95', name: 'Petrol 95', display_order: 1 },
            { fuel_type_id: 'DIESEL', name: 'Diesel', display_order: 2 },
          ],
          warehouses: ['WH-NOR', 'WH-RIV', 'WH-SUD'].map((w) => ({ warehouse_id: w })),
        },
      }
    : {}),
});

const API_P1: ParityCase[] = [
  reference('no session', 'none', unauthenticated),
  reference('manager', 'manager', ok),
  reference('dispatcher', 'dispatcher', ok),
  reference('admin', 'admin', ok),
];

const health = (name: string, as: ParityCaller): ParityCase => ({
  name,
  endpoint: 'API-P4',
  as,
  method: 'GET',
  path: '/health',
  expect: ok,
  content: { status: 'ok' },
});

const logout = (name: string, as: ParityCaller, expect: Expect, extra: Extra = {}): ParityCase => ({
  name,
  endpoint: 'API-02',
  as,
  method: 'POST',
  path: '/auth/logout',
  expect,
  ...extra,
});

// Last: on the API a logout ends the session the runner keeps for that role.
const API_02: ParityCase[] = [
  logout('no session', 'none', unauthenticated),
  logout('no CSRF header', 'manager', noCsrf, { csrf: false }),
  logout('manager', 'manager', { status: 204 }, { writes: true }),
  logout('dispatcher', 'dispatcher', { status: 204 }, { writes: true }),
  logout('admin', 'admin', { status: 204 }, { writes: true }),
];

export const PHASE_8_CASES: readonly ParityCase[] = [
  health('no session', 'none'),
  health('manager', 'manager'),
  ...API_01,
  ...API_03,
  ...API_P1,
  ...PAST_DAYS,
  ...API_09,
  ...API_10,
  ...API_19,
  ...API_04,
  ...API_05,
  ...API_09_AFTER,
  ...API_02,
];
