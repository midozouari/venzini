// P7: the parity table of the edits (API-13 reorder, move, quantity, reset) and the limits (API-14), run by the mock
// (apps/web/src/mocks/parity.test.ts) and by the real API (apps/api/test/api/mock-parity.e2e-spec.ts): same status,
// error code and field, in this order, once, from fresh data.
//
// The two sides make different plans, so a case finds its stops and routes in the current plan (`fromPlan`).
//
// Not in the table: 409 for a decided plan (with API-15 and API-16, Build 4); 422 ERR-PLAN-03, which the mock cannot
// reach: it does not calculate trips, and its plans can always be edited; 429 and 500.
import type { PlanView } from '@venzini/contracts';
import type { ParityCaller, ParityCase } from './phase-4';

/** The statuses both sides can return. API-11 is here only to make the plan. */
export const PHASE_7_STATUSES = {
  'API-11': [201],
  'API-13': [200, 400, 401, 403, 404, 409, 422],
  'API-14': [200, 400, 401, 403, 404],
} as const;

const ok = { status: 200 };
const unauthenticated = { status: 401, code: 'ERR-AUTH-05' };
const forbidden = { status: 403, code: 'ERR-AUTH-04' };
const notFound = { status: 404, code: 'ERR-API-01' };
const changed = { status: 409, code: 'ERR-API-03' };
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
    'a fuel not delivered at the stop',
    'manager',
    (v) => `?stop=${firstStop(v).stop_id}&fuel=NONE`,
    notFound,
  ),
  limits('an unknown plan', 'manager', stopAndFuel, notFound, () => 'PL-9999'),

  edit('no session', 'none', reorder(), unauthenticated),
  edit('dispatcher', 'dispatcher', reorder(), forbidden),
  edit('admin', 'admin', reorder(), forbidden),
  edit(
    'no CSRF header',
    'manager',
    reorder(),
    { status: 403, code: 'ERR-AUTH-06' },
    { csrf: false },
  ),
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
];
