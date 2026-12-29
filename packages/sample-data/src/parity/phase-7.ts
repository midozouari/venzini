// P7: the parity table of the edits (API-13 reorder, move, quantity, reset), the limits (API-14), the decisions
// (API-15, API-16) and their history (API-17, API-18), with the 409 answers of a partly decided and of a decided
// day, run by the mock (apps/web/src/mocks/parity.test.ts) and by the real API
// (apps/api/test/api/mock-parity.e2e-spec.ts): same status, error code and field, in this order, once, from fresh
// data.
//
// The two sides make different plans, so a case finds its stops and routes in the current plan (`fromPlan`).
//
// Not in the table: 422 ERR-PLAN-03, which the mock cannot reach: it does not calculate trips, and its plans can
// always be edited; 409 ERR-PLAN-04, because the mock knows the overloads of its scripted moves only (both sides
// have their own test); 429 and 500.
import type { PlanView } from '@venzini/contracts';
import type { ParityCaller, ParityCase } from './phase-4';

/** The statuses both sides can return. API-07 and API-11 are here only to make the plan and once it is decided. */
export const PHASE_7_STATUSES = {
  'API-07': [409],
  'API-11': [201, 409],
  'API-13': [200, 400, 401, 403, 404, 409, 422],
  'API-14': [200, 400, 401, 403, 404],
  'API-15': [200, 400, 401, 403, 404, 409],
  'API-16': [200, 400, 401, 403, 404, 409],
  'API-17': [200, 400, 401],
  'API-18': [200, 401, 404],
} as const;

const ok = { status: 200 };
const unauthenticated = { status: 401, code: 'ERR-AUTH-05' };
const forbidden = { status: 403, code: 'ERR-AUTH-04' };
const notFound = { status: 404, code: 'ERR-API-01' };
const changed = { status: 409, code: 'ERR-API-03' };
const decided = { status: 409, code: 'ERR-VAL-04' };
const noCsrf = { status: 403, code: 'ERR-AUTH-06' };
const invalid = (field: string, message?: string) => ({
  status: 400,
  code: 'ERR-VAL-02',
  field,
  ...(message ? { message } : {}),
});
const missing = (field: string) => ({ status: 400, code: 'ERR-VAL-01', field });

type Route = PlanView['routes'][number];

/** A trip with at least two stops that has another trip at its warehouse, that one, and one elsewhere. */
function tripsOf(view: PlanView): { from: Route; near: Route; far: Route } {
  for (const from of view.routes.filter((r) => r.stops.length > 1)) {
    const near = view.routes.find(
      (r) => r.tanker_id !== from.tanker_id && r.home_warehouse_id === from.home_warehouse_id,
    );
    const far = view.routes.find((r) => r.home_warehouse_id !== from.home_warehouse_id);
    if (near && far) return { from, near, far };
  }
  throw new Error('The plan has no trips to edit');
}

type EditBody = Record<string, unknown>;

const edit = (
  name: string,
  as: ParityCaller,
  bodyOf: (view: PlanView) => EditBody,
  expect: ParityCase['expect'],
  extra: Partial<ParityCase> & { planId?: (view: PlanView) => string } = {},
): ParityCase => {
  const { planId = (view) => view.plan.plan_id, ...rest } = extra;
  return {
    name,
    endpoint: 'API-13',
    as,
    method: 'POST',
    path: '/plans/{id}/edits',
    fromPlan: (view) => ({
      path: `/plans/${planId(view)}/edits`,
      body: { expected_version: view.plan.version, ...bodyOf(view) },
    }),
    expect,
    ...rest,
  };
};

const reorder =
  (over: EditBody = {}) =>
  (view: PlanView): EditBody => ({
    kind: 'reorder',
    stop_id: tripsOf(view).from.stops[0]!.stop_id,
    position: 2,
    ...over,
  });

const moveTo =
  (to: (trips: ReturnType<typeof tripsOf>) => string, over: EditBody = {}) =>
  (view: PlanView): EditBody => {
    const trips = tripsOf(view);
    return {
      kind: 'move',
      stop_id: trips.from.stops[0]!.stop_id,
      to_route_id: to(trips),
      position: 1,
      ...over,
    };
  };

const quantity =
  (litres: number, over: EditBody = {}) =>
  (view: PlanView): EditBody => {
    const stop = tripsOf(view).from.stops[0]!;
    return {
      kind: 'quantity',
      stop_id: stop.stop_id,
      fuel_type_id: stop.quantities[0]!.fuel_type_id,
      litres,
      ...over,
    };
  };

const reset = () => ({ kind: 'reset' });

const limits = (
  name: string,
  as: ParityCaller,
  query: (view: PlanView) => string,
  expect: ParityCase['expect'],
  planId: (view: PlanView) => string = (view) => view.plan.plan_id,
): ParityCase => ({
  name,
  endpoint: 'API-14',
  as,
  method: 'GET',
  path: '/plans/{id}/limits',
  fromPlan: (view) => ({ path: `/plans/${planId(view)}/limits${query(view)}` }),
  expect,
});

const firstStop = (view: PlanView) => tripsOf(view).from.stops[0]!;
const stopAndFuel = (view: PlanView) =>
  `?stop=${firstStop(view).stop_id}&fuel=${firstStop(view).quantities[0]!.fuel_type_id}`;

const stopsOf = (view: PlanView) => view.routes.flatMap((r) => r.stops);
/** A delivery with this status; the first one when there is none. */
const stopWith = (view: PlanView, status: string) =>
  (stopsOf(view).find((s) => s.decision_status === status) ?? stopsOf(view)[0]!).stop_id;

type DecisionExtra = Partial<ParityCase> & {
  over?: EditBody;
  planId?: (view: PlanView) => string;
  stopId?: (view: PlanView) => string;
};

/** API-15 on the first pending delivery, or API-16 with `approve_all` and `reject_all`. */
const decide = (
  name: string,
  as: ParityCaller,
  decision: 'approve' | 'reject' | 'approve_all' | 'reject_all',
  expect: ParityCase['expect'],
  {
    over = {},
    planId = (view) => view.plan.plan_id,
    stopId = (view) => stopWith(view, 'pending'),
    ...rest
  }: DecisionExtra = {},
): ParityCase => {
  const whole = decision.endsWith('_all');
  return {
    name: `${decision}: ${name}`,
    endpoint: whole ? 'API-16' : 'API-15',
    as,
    method: 'POST',
    path: whole ? '/plans/{id}/decision' : '/plans/{id}/stops/{stopId}/decision',
    fromPlan: (view) => ({
      path: `/plans/${planId(view)}/${whole ? '' : `stops/${stopId(view)}/`}decision`,
      body: { decision, expected_version: view.plan.version, ...over },
    }),
    expect,
    ...rest,
  };
};

/** What both decisions refuse in the same way. */
const refusedDecisions = (decision: 'approve' | 'approve_all'): ParityCase[] => [
  decide('no session', 'none', decision, unauthenticated),
  decide('dispatcher', 'dispatcher', decision, forbidden),
  decide('admin', 'admin', decision, forbidden),
  decide('no CSRF header', 'manager', decision, noCsrf, { csrf: false }),
  decide('no version', 'manager', decision, missing('expected_version'), {
    over: { expected_version: undefined },
  }),
  decide('an unknown decision', 'manager', decision, invalid('decision'), {
    over: { decision: 'postpone' },
  }),
  decide('an unknown plan', 'manager', decision, notFound, { planId: () => 'PL-9999' }),
  decide('another version', 'manager', decision, changed, { over: { expected_version: 99 } }),
];

const history = (
  name: string,
  query: string,
  expect: ParityCase['expect'] = ok,
  as: ParityCaller = 'manager',
): ParityCase => ({
  name,
  endpoint: 'API-17',
  as,
  method: 'GET',
  path: `/decisions${query}`,
  expect,
});

/** The newest entry of the sample history: the same on both sides. */
const SAMPLE_ENTRY = '1b4e0361-207a-4e42-b04a-5c3954f967f1';
const entry = (
  name: string,
  id: string,
  expect: ParityCase['expect'] = ok,
  as: ParityCaller = 'manager',
): ParityCase => ({ ...history(name, `/${id}`, expect, as), endpoint: 'API-18' });

const generate = (name: string, expect: ParityCase['expect']): ParityCase => ({
  name,
  endpoint: 'API-11',
  as: 'manager',
  method: 'POST',
  path: '/plans',
  body: { delivery_day: '2026-11-03' },
  expect,
});

export const PHASE_7_CASES: readonly ParityCase[] = [
  {
    name: 'makes the plan',
    endpoint: 'API-11',
    as: 'manager',
    method: 'POST',
    path: '/plans',
    body: { delivery_day: '2026-11-03' },
    writes: true,
    expect: { status: 201 },
  },

  limits('no session', 'none', stopAndFuel, unauthenticated),
  limits('dispatcher', 'dispatcher', stopAndFuel, forbidden),
  limits('admin', 'admin', stopAndFuel, forbidden),
  limits('a delivered fuel', 'manager', stopAndFuel, ok),
  limits('no stop', 'manager', () => '?fuel=P95', missing('stop')),
  limits('no fuel', 'manager', (v) => `?stop=${firstStop(v).stop_id}`, missing('fuel')),
  limits('an unknown stop', 'manager', () => '?stop=S-9999&fuel=P95', notFound),
  limits(
    'a stop of 41 characters',
    'manager',
    () => `?stop=${'x'.repeat(41)}&fuel=P95`,
    invalid('stop'),
  ),
  limits(
    'a fuel not delivered at the stop',
    'manager',
    (v) => `?stop=${firstStop(v).stop_id}&fuel=NONE`,
    notFound,
  ),
  limits('an unknown plan', 'manager', stopAndFuel, notFound, () => 'PL-9999'),

  edit('no session', 'none', reorder(), unauthenticated),
  edit('dispatcher', 'dispatcher', reorder(), forbidden),
  edit('admin', 'admin', reorder(), forbidden),
  edit('no CSRF header', 'manager', reorder(), noCsrf, { csrf: false }),
  edit('no stop', 'manager', reorder({ stop_id: undefined }), missing('stop_id')),
  edit(
    'no version',
    'manager',
    reorder({ expected_version: undefined }),
    missing('expected_version'),
  ),
  edit('position 0', 'manager', reorder({ position: 0 }), invalid('position')),
  edit('a field that is not allowed', 'manager', reorder({ litres: 1 }), invalid('litres')),
  edit('an unknown plan', 'manager', reorder(), notFound, { planId: () => 'PL-9999' }),
  edit('an unknown stop', 'manager', reorder({ stop_id: 'S-9999' }), notFound),
  edit('a stop of 40 characters', 'manager', reorder({ stop_id: 'x'.repeat(40) }), notFound),
  edit(
    'a stop of 41 characters',
    'manager',
    reorder({ stop_id: 'x'.repeat(41) }),
    invalid('stop_id'),
  ),
  edit(
    'an unknown route',
    'manager',
    moveTo(() => 'R-9999'),
    notFound,
  ),
  edit('another version', 'manager', reorder({ expected_version: 99 }), changed),
  edit('a reorder past the end', 'manager', reorder({ position: 99 }), invalid('position')),
  edit(
    'a move past the end',
    'manager',
    moveTo((t) => t.near.route_id, { position: 99 }),
    invalid('position'),
  ),
  edit(
    'a move to its own route',
    'manager',
    moveTo((t) => t.from.route_id),
    invalid('to_route_id'),
  ),
  edit(
    'a move to another warehouse',
    'manager',
    moveTo((t) => t.far.route_id),
    {
      status: 422,
      code: 'WARN-EDIT-01',
    },
  ),
  edit('a stop dropped where it is', 'manager', reorder({ position: 1 }), ok),
  edit('a reset without edits', 'manager', reset, ok),
  edit('a reorder', 'manager', reorder(), ok, { writes: true }),
  edit('the plan replaced by the first edit', 'manager', reorder(), changed, {
    planId: (view) => view.plan.parent_plan_id!,
  }),
  edit(
    'a move',
    'manager',
    moveTo((t) => t.near.route_id),
    ok,
    { writes: true },
  ),
  edit('a reset', 'manager', reset, ok, { writes: true }),
  edit(
    'the version before the reset',
    'manager',
    (view) => ({
      ...reorder()(view),
      expected_version: view.plan.version - 1,
    }),
    changed,
  ),

  edit('a quantity by a dispatcher', 'dispatcher', quantity(1_000), forbidden),
  edit('no litres', 'manager', quantity(0, { litres: undefined }), missing('litres')),
  edit('litres below 0', 'manager', quantity(-1), invalid('litres')),
  edit('litres that are no whole number', 'manager', quantity(10.5), invalid('litres')),
  edit('a quantity at an unknown stop', 'manager', quantity(1, { stop_id: 'S-9999' }), notFound),
  edit(
    'a quantity of a fuel not delivered at the stop',
    'manager',
    quantity(1_000, { fuel_type_id: 'NONE' }),
    invalid('fuel_type_id'),
  ),
  edit('a quantity on another version', 'manager', quantity(1, { expected_version: 99 }), changed),
  edit('a quantity', 'manager', quantity(1_001), ok, { writes: true }),
  edit('a reorder of the new plan', 'manager', reorder(), ok, { writes: true }),
  edit(
    'a quantity that would replace route edits',
    'manager',
    quantity(1_002),
    missing('confirm_replace_route_edits'),
  ),
  edit(
    'a quantity that replaces them, confirmed',
    'manager',
    quantity(1_002, { confirm_replace_route_edits: true }),
    ok,
    { writes: true },
  ),
  edit('a quantity of 0', 'manager', quantity(0), ok, { writes: true }),

  ...refusedDecisions('approve'),
  ...refusedDecisions('approve_all'),
  decide('an unknown delivery', 'manager', 'approve', notFound, { stopId: () => 'S-9999' }),
  decide('a note of 501 characters', 'manager', 'reject', invalid('note'), {
    over: { note: 'x'.repeat(501) },
  }),
  decide('a NUL character in the note', 'manager', 'reject', invalid('note'), {
    over: { note: 'closed\0' },
  }),
  decide('a note on the whole plan', 'manager', 'approve_all', invalid('note'), {
    over: { note: 'x' },
  }),
  decide('one delivery', 'manager', 'approve', ok, { writes: true }),
  decide('the same delivery again', 'manager', 'approve', decided, {
    stopId: (view) => stopWith(view, 'approved'),
  }),
  decide('an approved delivery', 'manager', 'reject', decided, {
    stopId: (view) => stopWith(view, 'approved'),
  }),
  generate('a new plan when a delivery is decided', decided),
  decide('one delivery', 'manager', 'reject', ok, { writes: true }),
  decide('on the plan replaced by the rejection', 'manager', 'approve', changed, {
    planId: (view) => view.plan.parent_plan_id!,
  }),
  decide('on the plan replaced by the rejection', 'manager', 'approve_all', changed, {
    planId: (view) => view.plan.parent_plan_id!,
  }),
  decide('the pending deliveries', 'manager', 'approve_all', ok, { writes: true }),
  ...(['approve', 'reject', 'approve_all', 'reject_all'] as const).map((d) =>
    decide('on a decided plan', 'manager', d, decided),
  ),
  edit('a reset of a decided plan', 'manager', reset, decided),
  edit(
    'a quantity on a decided plan',
    'manager',
    (view) => ({
      kind: 'quantity',
      stop_id: stopsOf(view)[0]!.stop_id,
      fuel_type_id: stopsOf(view)[0]!.quantities[0]!.fuel_type_id,
      litres: 1,
    }),
    decided,
  ),
  generate('a new plan for a decided day', decided),
  {
    name: 'resources of a decided day',
    endpoint: 'API-07',
    as: 'dispatcher',
    method: 'PUT',
    path: '/resources/2026-11-03',
    body: { tankers: [{ tanker_id: 'T-01', available: false }], drivers: [], stock: [] },
    expect: decided,
  },

  history('no session', '', unauthenticated, 'none'),
  history('manager', ''),
  history('dispatcher', '', ok, 'dispatcher'),
  history('admin', '', ok, 'admin'),
  history(
    'every filter',
    '?from=2026-10-01&to=2026-11-03&type=modified&station=ST001&user=x&q=sara&page=1&page_size=5',
  ),
  history('empty filters', '?station=&user=&q='),
  history('one day', '?from=2026-10-31&to=2026-10-31'),
  history(
    'to before from',
    '?from=2026-10-31&to=2026-10-30',
    invalid('to', 'To: must be on or after the start date'),
  ),
  history('a day that is not real', '?from=2026-11-31', invalid('from')),
  history('the year 0000', '?to=0000-01-01', invalid('to')),
  history('an unknown type', '?type=draft', invalid('type')),
  history('page 0', '?page=0', invalid('page')),
  history('201 entries on a page', '?page_size=201', invalid('page_size')),
  history('a page after the last', '?page=9007199254740991&page_size=200'),
  history('a search of 80 characters', `?q=${'x'.repeat(80)}`),
  history('a search of 81 characters', `?q=${'x'.repeat(81)}`, invalid('q')),
  history('a NUL character in the search', '?q=%00', invalid('q')),
  history('a NUL character in the station', '?station=ST001%00', invalid('station')),
  history('a user that is no UUID', '?user=sara.m'),
  history('a NUL character in the user', '?user=%00', invalid('user')),
  history('IDs of 40 characters', `?station=${'x'.repeat(40)}&user=${'x'.repeat(40)}`),
  history('a station of 41 characters', `?station=${'x'.repeat(41)}`, invalid('station')),
  history('a user of 41 characters', `?user=${'x'.repeat(41)}`, invalid('user')),

  entry('no session', SAMPLE_ENTRY, unauthenticated, 'none'),
  entry('manager', SAMPLE_ENTRY),
  entry('dispatcher', SAMPLE_ENTRY, ok, 'dispatcher'),
  entry('admin', SAMPLE_ENTRY, ok, 'admin'),
  entry('an unknown entry', '00000000-0000-4000-8000-000000000000', notFound),
  entry('an ID that is no UUID', 'LOG-1', notFound),
];
