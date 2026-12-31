// API-11 to API-16 and API-P2 (SDD 5.6.4, 5.6.5). The mock never calculates a plan (SDD 7.1):
// it returns the fixture plan, the scripted outcomes of SDD 7.2, or a simple generic answer
// (stops renumbered, values unchanged).
import {
  DayParam,
  displayDay,
  EditRequest,
  fillTemplate,
  FORECAST_DAYS,
  formatLitres,
  formatNumber,
  GeneratePlanRequest,
  LimitsQuery,
  PlanDecisionRequest,
  StopDecisionRequest,
  type DecisionEntry,
  type Limits,
  type PlanDecisionResponse,
  type PlanView,
  type Resources,
  type Route,
  type Severity,
  type Stop,
  type StopDecisionResponse,
  type Trip,
} from '@venzini/contracts';
import { http } from 'msw';
import { addDays } from '@/lib/format';
import { nowIso } from '../clock';
import { fixtures } from '../fixtures';
import { api, fail, invalid, json, readBody, readQuery, route as endpoint } from '../http';
import {
  clone,
  store,
  type DayPlan,
  type EditRecord,
  type PlanRecord,
  type UserRecord,
} from '../store';

const DEMO_DAY = fixtures.demo.default_delivery_day;
// A plan can be made for the 7 forecast days only (Entry 119): the demo day is the first one.
const LAST_PLAN_DAY = addDays(DEMO_DAY, FORECAST_DAYS - 1);
const FIXTURE_PLAN_ID = fixtures.optimal.view.plan.plan_id;
const NOT_DISPATCHED = fillTemplate('TPL-UNS-02', {});
const fuelName = (id: string) =>
  fixtures.reference.fuel_types.find((f) => f.fuel_type_id === id)?.name ?? id;

// ---------- helpers ----------

interface StopOnRoute {
  route: Route;
  stop: Stop;
}

/** The stop, if this fuel is delivered there (API-14). */
function findDelivery(view: PlanView, stopId: string, fuel: string) {
  const loc = findStop(view, stopId);
  return loc?.stop.quantities.some((q) => q.fuel_type_id === fuel) ? loc : undefined;
}

const stopsWithRoute = (view: PlanView): StopOnRoute[] =>
  view.routes.flatMap((route) => route.stops.map((stop) => ({ route, stop })));

const findStop = (view: PlanView, stopId: string) =>
  stopsWithRoute(view).find(({ stop }) => stop.stop_id === stopId);

const findStation = (view: PlanView, stationId: string) =>
  stopsWithRoute(view).find(({ stop }) => stop.station_id === stationId);

const allStops = (view: PlanView) => view.routes.flatMap((r) => r.stops);

function renumber(route: Route): void {
  route.stops.forEach((s, i) => (s.stop_order = i + 1));
}

function dropStops(view: PlanView, dropped: (s: Stop) => boolean): void {
  for (const r of view.routes) {
    r.stops = r.stops.filter((s) => !dropped(s));
    renumber(r);
  }
}

/** The station is listed as not served, with its true reason (FR-38). */
const listUnserved = (view: PlanView, stop: Stop, reason: string) =>
  view.unserved.push(
    ...stop.quantities.map((q) => ({
      station_id: stop.station_id,
      fuel_type_id: q.fuel_type_id,
      risk_level: stop.risk_level,
      hours_to_stockout: stop.hours_to_stockout,
      reason,
    })),
  );

/** The plan as sent: flags a draft built on older resources (FR-11 alternative flow). */
function send(view: PlanView, day: string, status = 200) {
  const latest = store.state.resources[day]?.resource_version_id;
  const resources_changed =
    view.plan.status !== 'decided' && !!latest && latest !== view.plan.resource_version_id;
  return json({ ...view, plan: { ...view.plan, resources_changed } }, status);
}

/**
 * D-23, as the API (P7): an approved action stays approved only if its tanker, litres and arrival are unchanged;
 * the others are pending. Returns the approvals kept and those returned to pending, by stop ID.
 */
function keepApprovals(from: PlanView, to: PlanView): { kept: string[]; returned: string[] } {
  const litres = (s: Stop) => JSON.stringify(s.quantities.map((q) => q.final_l));
  const kept: string[] = [];
  const returned: string[] = [];
  for (const { route, stop } of stopsWithRoute(to)) {
    const old = findStation(from, stop.station_id);
    stop.decision_status = 'pending';
    if (old?.stop.decision_status !== 'approved') continue;
    const same =
      old.route.tanker_id === route.tanker_id &&
      old.stop.est_arrival === stop.est_arrival &&
      litres(old.stop) === litres(stop);
    if (same) stop.decision_status = 'approved';
    (same ? kept : returned).push(stop.stop_id);
  }
  return { kept, returned };
}

function planStatus(view: PlanView, dp: DayPlan): PlanView['plan']['status'] {
  const stops = allStops(view);
  const pending = stops.filter((s) => s.decision_status === 'pending').length;
  const anyDecided = stops.some((s) => s.decision_status !== 'pending') || dp.rejected.size > 0;
  if (pending === 0 && (stops.length > 0 || dp.rejected.size > 0)) return 'decided';
  if (anyDecided) return 'partly_decided';
  return view.plan.kind === 'edited' ? 'edited' : 'draft';
}

/** The overloads of the plan, or of one tanker: both its trips count (FR-77). */
function overloads(view: PlanView, tankerId?: string) {
  const routes = view.routes.filter((r) => r.tanker_id === tankerId).map((r) => r.route_id);
  return view.risks.filter(
    (r) => r.type === 'RISK-01' && (!tankerId || r.affected.routes.some((x) => routes.includes(x))),
  );
}

/** ERR-PLAN-04 naming the tanker, its load and its capacity (FR-77). */
function overloadError(view: PlanView, routeId: string) {
  const r = view.routes.find((x) => x.route_id === routeId)!;
  return fail('ERR-PLAN-04', {
    tanker: r.tanker_id,
    load: formatNumber(r.load.assigned_l),
    capacity: formatNumber(r.load.capacity_l),
    excess: formatNumber(Math.max(0, r.load.assigned_l - r.load.capacity_l)),
  });
}

/** A plan that may change: its day, its state and the plan of now. */
type Current = NonNullable<ReturnType<typeof store.findPlan>>;

/** Common checks of every plan write: known plan, current, not decided, same version (NFR-26). */
function checkWrite(planId: string, expectedVersion: number): Current | Response {
  const found = store.findPlan(planId);
  if (!found) return store.state.planArchive.has(planId) ? fail('ERR-API-03') : fail('ERR-API-01');
  const { status, version } = found.cur.plan;
  if (status === 'decided') return fail('ERR-VAL-04', { day: displayDay(found.day) });
  if (version !== expectedVersion) return fail('ERR-API-03');
  return found;
}

function commit(dp: DayPlan, record: PlanRecord): PlanView {
  record.view.plan.status = planStatus(record.view, dp);
  record.view.approval_blocked = overloads(record.view).length > 0;
  dp.current = record;
  store.archive(record.view);
  return record.view;
}

/** A new optimal plan in place of the current one (FR-59, FR-82): the edits to come compare with it. */
function commitOptimal(dp: DayPlan, view: PlanView, limits: PlanRecord['limits'], version: number) {
  const { plan_id, resource_version_id } = dp.current.view.plan;
  Object.assign(view.plan, {
    plan_id: store.nextPlanId(),
    kind: 'optimal',
    parent_plan_id: plan_id,
    version,
    resource_version_id,
  });
  view.comparison = null;
  view.risks = [];
  dp.baseline = { view, limits };
  dp.scriptBase = false;
  return commit(dp, dp.baseline);
}

function edited(dp: DayPlan, view: PlanView): void {
  const cur = dp.current.view;
  view.plan.version = cur.plan.version + 1;
  if (cur.plan.kind === 'optimal') {
    view.plan.plan_id = store.nextPlanId(); // the first edit copies the optimal plan (SEQ-03)
    view.plan.kind = 'edited';
    view.plan.parent_plan_id = dp.baseline.view.plan.plan_id;
  } else {
    view.plan.plan_id = cur.plan.plan_id;
    view.plan.parent_plan_id = cur.plan.parent_plan_id;
  }
  view.plan.resource_version_id = cur.plan.resource_version_id;
  view.plan.delivery_day = cur.plan.delivery_day;
}

/**
 * The quantity edits still in force; those of `except` (a station, or one of its fuels) are replaced or gone.
 */
const quantityEdits = (dp: DayPlan, except?: { station: string; fuel?: string }): EditRecord[] =>
  dp.edits.filter(
    ({ quantityOf: of }) =>
      of &&
      !(except?.station === of.station && (except.fuel === undefined || except.fuel === of.fuel)),
  );

function recordEdit(
  dp: DayPlan,
  kind: EditRecord['kind'],
  summary: string,
  quantityOf?: EditRecord['quantityOf'],
): void {
  dp.edits.push({ edit_id: store.nextEditId(), kind, at: nowIso(), summary, quantityOf });
}

function sumLitres(view: PlanView): void {
  for (const r of view.routes) {
    r.totals.litres = r.stops.reduce(
      (a, s) => a + s.quantities.reduce((b, q) => b + q.final_l, 0),
      0,
    );
    r.load.assigned_l = r.totals.litres;
  }
  view.plan.totals.litres = view.routes.reduce((a, r) => a + r.totals.litres, 0);
}

/** A copy of the demo-day plan for another day: same plan, dates moved (generic answer). */
function planForDay(day: string): PlanRecord {
  const text = JSON.stringify(fixtures.optimal).replaceAll(DEMO_DAY, day);
  return JSON.parse(text) as PlanRecord;
}

const SEVERITY_ORDER: Severity[] = ['high', 'medium', 'low'];

/** A whole-plan snapshot has the same shape as the sample history (UI-07 detail). */
const planSnapshot = (view: PlanView) => ({
  plan_id: view.plan.plan_id,
  routes: view.routes.length,
  stops: allStops(view).length,
  total_litres: view.plan.totals.litres,
});

const stopSnapshot = (
  view: PlanView,
  { route, stop }: StopOnRoute,
  litres: 'recommended_l' | 'final_l',
) => ({
  plan_id: view.plan.plan_id,
  station_id: stop.station_id,
  station_name: stop.station_name,
  tanker_id: route.tanker_id,
  stop_order: stop.stop_order,
  est_arrival: stop.est_arrival,
  quantities: stop.quantities.map((q) => ({ fuel_type_id: q.fuel_type_id, litres: q[litres] })),
});

/** What the entry of one stop is about: the stop as recommended, and as decided. */
function aboutStop(dp: DayPlan, view: PlanView, loc: StopOnRoute) {
  const first = findStation(dp.baseline.view, loc.stop.station_id);
  return {
    scope: 'action' as const,
    station_id: loc.stop.station_id,
    stop_id: loc.stop.stop_id,
    original_recommendation: first
      ? stopSnapshot(dp.baseline.view, first, 'recommended_l')
      : stopSnapshot(view, loc, 'recommended_l'),
    final_version: stopSnapshot(view, loc, 'final_l'),
  };
}

const aboutPlan = (dp: DayPlan, view: PlanView) => ({
  scope: 'plan' as const,
  station_id: null,
  stop_id: null,
  original_recommendation: planSnapshot(dp.baseline.view),
  final_version: planSnapshot(view),
});

/** What was sent out, and its cost against the optimal plan: nothing after a rejection. */
function outcomeOf(decision: Decision, view: PlanView, wasEdited: boolean) {
  if (decision === 'rejected')
    return { plan_label: 'not dispatched' as const, cost_diff_usd: null, cost_diff_pct: null };
  const { cost_diff, cost_diff_pct } = view.comparison ?? { cost_diff: 0, cost_diff_pct: 0 };
  return {
    plan_label: wasEdited ? ('modified' as const) : ('as recommended' as const),
    cost_diff_usd: cost_diff,
    cost_diff_pct,
  };
}

type Decision = DecisionEntry['decision'];

/** One append-only decision log entry (FR-72, TBL-24), of one stop or of the whole plan. */
function logDecision(
  { day, dp }: Current,
  view: PlanView,
  user: UserRecord,
  decision: Decision,
  loc: StopOnRoute | null,
  note?: string,
): string {
  // AI-07: litres the manager set are a change too.
  const wasEdited = view.plan.kind === 'edited' || quantityEdits(dp).length > 0;
  const cost = view.plan.totals.cost_usd;
  const entry: DecisionEntry = {
    entry_id: crypto.randomUUID(),
    decided_at: nowIso(),
    manager: { id: user.id, full_name: user.full_name },
    decision,
    ...(loc ? aboutStop(dp, view, loc) : aboutPlan(dp, view)),
    ...outcomeOf(decision, view, wasEdited),
    risk_count: view.risks.length,
    max_severity: SEVERITY_ORDER.find((s) => view.risks.some((r) => r.severity === s)) ?? null,
    plan_id: view.plan.plan_id,
    delivery_day: day,
    was_edited: wasEdited,
    edits: dp.edits.map(({ edit_id, kind, at, summary }) => ({ edit_id, kind, at, summary })),
    risks_shown: view.risks.map((r) => ({ type: r.type, severity: r.severity, reason: r.reason })),
    cost_optimal: view.comparison ? view.comparison.cost_optimal : cost,
    cost_final: cost,
    note: note || null,
    input_versions: {
      resource_version: view.plan.resource_version_id,
      forecast: fixtures.demo.model_versions['forecast'] ?? '',
      templates: fixtures.demo.model_versions['templates'] ?? '',
    },
    correlation_id: crypto.randomUUID(),
  };
  store.state.decisions.unshift(entry);
  return entry.entry_id;
}

/** BR-30: when the plan is decided, the day's resources lock and its trips can be recorded. */
function onDecided(day: string, view: PlanView): void {
  if (view.plan.status !== 'decided') return;
  const res = store.state.resources[day];
  if (res) res.locked = true;
  for (const r of view.routes) {
    if (!r.stops.some((s) => s.decision_status === 'approved')) continue;
    const taken = store.state.trips.some((t) => t.route_id === r.route_id);
    const trip: Trip = {
      route_id: taken ? `${r.route_id}-${day.slice(5).replace('-', '')}` : r.route_id,
      plan_id: view.plan.plan_id,
      delivery_day: day,
      trip_no: r.trip_no,
      tanker_id: r.tanker_id,
      driver: r.driver,
      home_warehouse_id: r.home_warehouse_id,
      est_departure: r.est_departure,
      est_return: r.est_return,
      actual_departure: null,
      actual_return: null,
      trip_status: 'planned',
      time_gap_min: null,
      time_gap_pct: null,
      cancel_reason: null,
    };
    store.state.trips.push(trip);
  }
}

const unknownLimits = (station: string): Limits => ({
  max_l: null,
  binding_limit: 'unknown',
  limits: { tanker: null, tank: null, warehouse: null },
  hint: `Max for this stop: not available. The limit for ${station} can't be computed.`,
});

const limitsOf = (dp: DayPlan, station: string, fuel: string): Limits | undefined => {
  const key = `${station}|${fuel}`;
  return dp.current.limits[key] ?? dp.baseline.limits[key];
};

/** The day is checked before its state, like the API: a past decided day is out of range. */
function dayOutOfRange(day: string): Response | null {
  if (day >= DEMO_DAY && day <= LAST_PLAN_DAY) return null;
  const rule = `must be between ${displayDay(DEMO_DAY)} and ${displayDay(LAST_PLAN_DAY)}`;
  return invalid('Delivery day', rule, 'delivery_day');
}

/** What the day lacks to make a plan (ERR-PLAN-01), if anything. */
function missingResource(res: Resources): string | null {
  if (!res.tankers.some((t) => t.available)) return 'no tankers';
  if (!res.drivers.some((d) => d.available)) return 'no drivers';
  if (res.stock.every((s) => s.stock_l === 0)) return 'no fuel stock at any warehouse';
  return null;
}

/** The resources a plan of the day is made from, or why no plan can be made (API-11). */
function resourcesForPlan(day: string): Resources | Response {
  const outside = dayOutOfRange(day);
  if (outside) return outside;
  const res = store.state.resources[day];
  const status = store.state.plans.get(day)?.current.view.plan.status;
  if (res?.locked || status === 'decided') return fail('ERR-VAL-04', { day: displayDay(day) });
  // SM-01: refused, so the decisions already made are never lost.
  if (status === 'partly_decided')
    return fail('ERR-VAL-04', { day: displayDay(day) }, { variant: 'partly_decided' });
  if (!res) return fail('ERR-PLAN-02', { day: displayDay(day) });
  const missing = missingResource(res);
  return missing ? fail('ERR-PLAN-01', { missing, day: displayDay(day) }) : res;
}

// ---------- edits (API-13) ----------

type Edit<K extends EditRequest['kind']> = Extract<EditRequest, { kind: K }>;

/** FR-60: restore the optimal plan exactly; without route edits there is nothing to reset. */
function resetPlan({ day, dp, cur }: Current) {
  if (cur.plan.kind === 'optimal') return send(cur, day);
  const { view: optimal, limits } = dp.baseline;
  const view = clone(optimal);
  keepApprovals(cur, view);
  view.plan.version = cur.plan.version + 1;
  dp.edits = quantityEdits(dp);
  commit(dp, { view, limits });
  dp.scriptBase =
    day === DEMO_DAY && view.plan.plan_id === FIXTURE_PLAN_ID && dp.rejected.size === 0;
  return send(view, day);
}

/** The stop taken out of its place and put in another, on the same route or not. */
function putStop(view: PlanView, { route, stop }: StopOnRoute, to: Route, position: number) {
  const from = view.routes.find((r) => r.route_id === route.route_id)!;
  const target = view.routes.find((r) => r.route_id === to.route_id)!;
  const [moved] = from.stops.splice(stop.stop_order - 1, 1);
  target.stops.splice(position - 1, 0, moved!);
  renumber(from);
  renumber(target);
}

/** The plan after a route edit: the scripted one, or the stop in its new place and the values as they were. */
function commitRouteEdit(
  { day, dp, cur }: Current,
  scripted: PlanRecord | undefined,
  place: (view: PlanView) => void,
  kind: 'reorder' | 'move',
  summary: string,
) {
  const view = clone(scripted?.view ?? cur);
  if (!scripted) place(view);
  keepApprovals(cur, view);
  view.comparison ??= zeroComparison(dp);
  edited(dp, view);
  recordEdit(dp, kind, summary);
  dp.scriptBase = false;
  return send(commit(dp, { view, limits: scripted?.limits ?? dp.current.limits }), day);
}

const positionError = (last: number) =>
  invalid('Position', `must be between 1 and ${last}`, 'position');

/** FR-55: another place on the same route. */
function reorderStop(plan: Current, loc: StopOnRoute, { position }: Edit<'reorder'>) {
  const { route, stop } = loc;
  if (position > route.stops.length) return positionError(route.stops.length);
  if (position === stop.stop_order) return send(plan.cur, plan.day); // dropped where it was
  const scripted = plan.dp.scriptBase
    ? fixtures.scriptedEdits.reorders.find(
        (r) =>
          r.station_id === stop.station_id &&
          r.route_id === route.route_id &&
          r.position === position,
      )
    : undefined;
  const words = { station: stop.station_id, position, tanker: route.tanker_id };
  return commitRouteEdit(
    plan,
    scripted?.outcome,
    (view) => putStop(view, loc, route, position),
    'reorder',
    fillTemplate('TPL-HIST-01', words),
  );
}

/** A place on another route of the same warehouse. */
function moveStop(plan: Current, loc: StopOnRoute, { position, to_route_id }: Edit<'move'>) {
  const { route, stop } = loc;
  const target = plan.cur.routes.find((r) => r.route_id === to_route_id);
  if (!target) return fail('ERR-API-01');
  if (target.route_id === route.route_id)
    return invalid('To route ID', 'must be another route', 'to_route_id');
  if (target.home_warehouse_id !== route.home_warehouse_id)
    return fail('WARN-EDIT-01', { warehouse: route.home_warehouse_id }); // nothing changed
  if (position > target.stops.length + 1) return positionError(target.stops.length + 1);
  const scripted = plan.dp.scriptBase
    ? fixtures.scriptedEdits.moves.find(
        (m) =>
          m.station_id === stop.station_id &&
          m.to_route_id === to_route_id &&
          m.position === position,
      )
    : undefined;
  const words = { station: stop.station_id, tanker: target.tanker_id, position };
  return commitRouteEdit(
    plan,
    scripted?.outcome,
    (view) => putStop(view, loc, target, position),
    'move',
    fillTemplate('TPL-HIST-02', words),
  );
}

/** ERR-VAL-05: more than the BR-28 maximum, naming the limit that binds. */
function overMaximum({ route }: StopOnRoute, fuel: string, { binding_limit, max_l }: Limits) {
  const max = formatNumber(max_l!);
  const field = { field: 'litres' };
  if (binding_limit === 'tanker')
    return fail('ERR-VAL-05a', { tanker: route.tanker_id, max }, field);
  if (binding_limit === 'tank') return fail('ERR-VAL-05b', { max }, field);
  const warehouse = route.home_warehouse_id;
  return fail('ERR-VAL-05c', { fuel: fuelName(fuel), warehouse, max }, field);
}

/** Why these litres can't be set, or null. */
function litresError(dp: DayPlan, loc: StopOnRoute, edit: Edit<'quantity'>): Response | null {
  const fuel = edit.fuel_type_id;
  if (!loc.stop.quantities.some((q) => q.fuel_type_id === fuel))
    return invalid('Fuel type ID', 'is not delivered at this stop', 'fuel_type_id');
  const routeEdited = dp.edits.some((e) => e.kind === 'reorder' || e.kind === 'move');
  if (routeEdited && edit.confirm_replace_route_edits !== true)
    return fail(
      'ERR-VAL-01',
      { field: 'Confirm replace route edits' },
      { field: 'confirm_replace_route_edits' },
    );
  const limits = limitsOf(dp, loc.stop.station_id, fuel);
  if (!limits || limits.max_l === null)
    return invalid('Litres', 'the maximum for this stop is not known', 'litres');
  return edit.litres > limits.max_l ? overMaximum(loc, fuel, limits) : null;
}

/** The new litres in the plan; a stop with nothing left to deliver is no longer served. */
function changeLitres(view: PlanView, station: string, edit: Edit<'quantity'>): void {
  const stop = findStation(view, station)?.stop;
  if (!stop) return;
  for (const q of stop.quantities)
    if (q.fuel_type_id === edit.fuel_type_id) q.final_l = edit.litres;
  if (stop.quantities.some((q) => q.final_l !== 0)) return;
  dropStops(view, (s) => s === stop);
  listUnserved(view, stop, fillTemplate('TPL-UNS-ZERO', {}));
}

/** FR-58: the litres of one fuel, checked against the BR-28 maximum, then a new optimal plan (FR-59). */
function setLitres({ day, dp, cur }: Current, loc: StopOnRoute, edit: Edit<'quantity'>) {
  const refused = litresError(dp, loc, edit);
  if (refused) return refused;
  const station = loc.stop.station_id;
  const fuel = edit.fuel_type_id;

  const view = clone(dp.baseline.view); // route edits are replaced (FR-59)
  changeLitres(view, station, edit);
  keepApprovals(cur, view);
  // Only a decision closes the day (FR-71).
  const pending = allStops(view).some((s) => s.decision_status === 'pending');
  if (cur.plan.status === 'partly_decided' && !pending)
    return invalid(
      'Litres',
      'nothing would be left to decide; reject the delivery instead',
      'litres',
    );
  sumLitres(view);
  dp.edits = quantityEdits(dp, { station, fuel });
  const words = { station, fuel: fuelName(fuel), litres: formatLitres(edit.litres) };
  recordEdit(dp, 'quantity', fillTemplate('TPL-HIST-03', words), { station, fuel });
  return send(commitOptimal(dp, view, dp.baseline.limits, cur.plan.version + 1), day);
}

// ---------- decisions (API-15) ----------

const planState = ({ plan }: PlanView) => ({
  plan_id: plan.plan_id,
  status: plan.status,
  version: plan.version,
});

function approveStop(plan: Current, loc: StopOnRoute, user: UserRecord, note?: string) {
  const { day, dp, cur } = plan;
  const overload = overloads(cur, loc.route.tanker_id)[0];
  if (overload) return overloadError(cur, overload.affected.routes[0]!); // FR-77
  const view = clone(cur);
  const approved = findStop(view, loc.stop.stop_id)!;
  approved.stop.decision_status = 'approved';
  view.plan.version = cur.plan.version + 1;
  const logId = logDecision(plan, view, user, 'approved', approved, note);
  commit(dp, { view, limits: dp.current.limits });
  onDecided(day, view);
  const response: StopDecisionResponse = {
    stop: { stop_id: loc.stop.stop_id, decision_status: 'approved' },
    plan: planState(view),
    replan: null,
    log_entry_ids: [logId],
  };
  return json(response);
}

/** The re-plan of SDD 7.2 for this station: used once, on the demo day. */
function scriptedReplan({ day, dp, cur }: Current, station: string): PlanRecord | undefined {
  if (day !== DEMO_DAY || dp.usedReplans.has(station)) return undefined;
  const scripted = fixtures.scriptedEdits.replans.find((r) => r.rejected_station_id === station);
  if (!scripted) return undefined;
  dp.usedReplans.add(station);
  const view = clone(scripted.outcome.view);
  dropStops(view, (s) => dp.rejected.has(s.station_id));
  const listed = new Set(view.unserved.map((u) => u.station_id));
  view.unserved.push(
    ...cur.unserved.filter((u) => u.reason === NOT_DISPATCHED && !listed.has(u.station_id)),
  );
  return { view, limits: scripted.outcome.limits };
}

/** The generic answer: the same plan without the station. */
function planWithout({ dp, cur }: Current, stop: Stop): PlanRecord {
  const view = clone(cur);
  dropStops(view, (s) => s.station_id === stop.station_id);
  listUnserved(view, stop, NOT_DISPATCHED);
  sumLitres(view);
  return { view, limits: dp.current.limits };
}

/** FR-82: a new optimal plan without the station; unchanged approvals are kept. */
function rejectStop(plan: Current, loc: StopOnRoute, user: UserRecord, note?: string) {
  const { day, dp, cur } = plan;
  const { stop_id, station_id, risk_level } = loc.stop;
  const logId = logDecision(plan, cur, user, 'rejected', loc, note);
  dp.rejected.add(station_id);
  const scripted = scriptedReplan(plan, station_id);
  const { view, limits } = scripted ?? planWithout(plan, loc.stop);
  const { kept, returned } = keepApprovals(cur, view); // D-23
  // The scripted plan does not know the litres set before it.
  dp.edits = scripted ? [] : quantityEdits(dp, { station: station_id });
  commitOptimal(dp, view, limits, 1);
  onDecided(day, view);
  const response: StopDecisionResponse = {
    stop: { stop_id, decision_status: 'rejected' },
    plan: planState(view),
    replan: {
      previous_plan_id: cur.plan.plan_id,
      not_dispatched: { station_id, risk_level },
      kept_approved: kept,
      returned_to_pending: returned,
      newly_served: allStops(view)
        .map((s) => s.station_id)
        .filter((s) => !findStation(cur, s)),
      no_longer_served: allStops(cur)
        .filter((s) => s.decision_status === 'approved' && !findStation(view, s.station_id))
        .map((s) => ({ station_id: s.station_id, risk_level: s.risk_level })),
    },
    log_entry_ids: [logId],
  };
  return json(response);
}

// ---------- handlers ----------

export const planHandlers = [
  http.post(
    api('/plans'),
    endpoint('API-11', async ({ request }) => {
      const body = await readBody(request, GeneratePlanRequest);
      if ('error' in body) return body.error;
      const day = body.data.delivery_day;
      const res = resourcesForPlan(day);
      if (res instanceof Response) return res;

      const record = day === DEMO_DAY ? clone(fixtures.optimal) : planForDay(day);
      const first = day === DEMO_DAY && !store.state.planArchive.has(FIXTURE_PLAN_ID);
      record.view.plan.plan_id = first ? FIXTURE_PLAN_ID : store.nextPlanId();
      record.view.plan.resource_version_id = res.resource_version_id;
      const dp: DayPlan = {
        current: record,
        baseline: record,
        scriptBase: first,
        usedReplans: new Set(),
        rejected: new Set(),
        edits: [],
      };
      store.state.plans.set(day, dp);
      store.archive(record.view);
      return send(record.view, day, 201);
    }),
  ),

  http.get(
    api('/plans'),
    endpoint('API-P2', ({ request }) => {
      const q = readQuery(request, DayParam);
      if ('error' in q) return q.error;
      const dp = store.state.plans.get(q.data.day);
      return dp ? send(dp.current.view, q.data.day) : fail('ERR-API-01'); // UI offers "Generate plan"
    }),
  ),

  http.get<{ id: string }>(
    api('/plans/:id'),
    endpoint('API-12', ({ params }) => {
      const found = store.findPlan(params.id);
      if (found) return send(found.cur, found.day);
      const archived = store.state.planArchive.get(params.id);
      return archived ? json(archived) : fail('ERR-API-01');
    }),
  ),

  http.get<{ id: string }>(
    api('/plans/:id/limits'),
    endpoint('API-14', ({ request, params }) => {
      const q = readQuery(request, LimitsQuery);
      if ('error' in q) return q.error;
      const found = store.findPlan(params.id);
      const view = found?.cur ?? store.state.planArchive.get(params.id);
      const loc = view && findDelivery(view, q.data.stop, q.data.fuel);
      if (!loc) return fail('ERR-API-01');
      const station = loc.stop.station_id;
      const limits = found ? limitsOf(found.dp, station, q.data.fuel) : undefined;
      return json(limits ?? unknownLimits(station));
    }),
  ),

  http.post<{ id: string }>(
    api('/plans/:id/edits'),
    endpoint('API-13', async ({ request, params }) => {
      const body = await readBody(request, EditRequest);
      if ('error' in body) return body.error;
      const edit = body.data;
      const plan = checkWrite(params.id, edit.expected_version);
      if (plan instanceof Response) return plan;
      if (edit.kind === 'reset') return resetPlan(plan);
      const loc = findStop(plan.cur, edit.stop_id);
      if (!loc) return fail('ERR-API-01');
      if (edit.kind === 'reorder') return reorderStop(plan, loc, edit);
      if (edit.kind === 'move') return moveStop(plan, loc, edit);
      return setLitres(plan, loc, edit);
    }),
  ),

  http.post<{ id: string; stopId: string }>(
    api('/plans/:id/stops/:stopId/decision'),
    endpoint('API-15', async ({ request, params, user }) => {
      const body = await readBody(request, StopDecisionRequest);
      if ('error' in body) return body.error;
      const plan = checkWrite(params.id, body.data.expected_version);
      if (plan instanceof Response) return plan;
      const loc = findStop(plan.cur, params.stopId);
      if (!loc) return fail('ERR-API-01');
      if (loc.stop.decision_status !== 'pending')
        return fail('ERR-VAL-04', { day: displayDay(plan.day) });
      const decide = body.data.decision === 'approve' ? approveStop : rejectStop;
      return decide(plan, loc, user!, body.data.note);
    }),
  ),

  http.post<{ id: string }>(
    api('/plans/:id/decision'),
    endpoint('API-16', async ({ request, params, user }) => {
      const body = await readBody(request, PlanDecisionRequest);
      if ('error' in body) return body.error;
      const plan = checkWrite(params.id, body.data.expected_version);
      if (plan instanceof Response) return plan;
      const { day, dp, cur } = plan;
      const decision = body.data.decision === 'approve_all' ? 'approved' : 'rejected';
      const view = clone(cur);
      const pending = stopsWithRoute(view).filter((x) => x.stop.decision_status === 'pending');
      if (pending.length === 0) return fail('ERR-VAL-04', {}, { variant: 'nothing_to_decide' });
      const overload = overloads(cur)[0];
      if (decision === 'approved' && overload)
        return overloadError(cur, overload.affected.routes[0]!); // FR-77

      for (const { stop } of pending) stop.decision_status = decision;
      // FR-80: one entry per stop, and one for the plan.
      const ids = [...pending, null].map((loc) => logDecision(plan, view, user!, decision, loc));
      view.plan.version = cur.plan.version + 1;
      commit(dp, { view, limits: dp.current.limits });
      onDecided(day, view);
      const response: PlanDecisionResponse = {
        plan: planState(view),
        decided_actions: pending.length,
        resources_locked: store.state.resources[day]?.locked ?? false,
        log_entry_ids: ids,
      };
      return json(response);
    }),
  ),
];

function zeroComparison(dp: DayPlan): NonNullable<PlanView['comparison']> {
  const cost = dp.baseline.view.plan.totals.cost_usd;
  return {
    cost_optimal: cost,
    cost_new: cost,
    cost_diff: cost === null ? null : 0,
    cost_diff_pct: cost === null ? null : 0,
    km_diff_pct: 0,
    minutes_diff_pct: 0,
    why: null,
  };
}
