// The complete v1 sample data set for all 26 tables (P2-T5), ready for the database seed (P2-T6). It
// is the MVP's demo state (the same IDs and values the web app shows) made relationally consistent,
// plus the three-year history of dataset/history.ts. Built in memory, never written to the repo;
// a pinned hash in the tests proves it never changes unnoticed. Fake data only.
import { createHash } from 'node:crypto';
import {
  distanceBetween,
  type DistanceMatrixResult,
  PlanNotes,
  toDistanceEntries,
} from '@venzini/contracts';
import { addDays, displayDate, localMinutesToIso } from '../dates';
import { buildState, generateFixtures, OPTIMAL_PLAN_ID, PAST_PLAN_ID } from '../fixtures';
import {
  DELIVERY_DAY,
  DEMO_NOW,
  DRIVERS,
  FUEL_PRICE_USD_PER_L,
  FUEL_TYPES,
  PAST_DAY,
  REFERENCE_DATE,
  STATIONS,
  TANKERS,
  UNLOADING_BASE_MIN,
  UNLOADING_MIN_PER_1000L,
  WAREHOUSES,
} from '../master';
import { rngFor } from '../prng';
import type { Fixtures } from '../schemas';
import { generateHistory, type HistoryResult } from './history';
import type {
  AppUserRow,
  Dataset,
  DecisionLogEntryRow,
  DriverAvailabilityRow,
  ForecastRow,
  LoginAttemptRow,
  PlanEditRow,
  PlanRow,
  ResourceVersionRow,
  RiskRow,
  RouteRow,
  SequenceMaxima,
  SessionRow,
  StopQuantityRow,
  StopRow,
  TankerAvailabilityRow,
  WarehouseStockRow,
} from './types';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const pad = (n: number, width: number) => String(n).padStart(width, '0');
const minutesBetween = (a: string, b: string) =>
  Math.round((Date.parse(b) - Date.parse(a)) / 60000);
const plusMinutes = (iso: string, m: number) =>
  new Date(Date.parse(iso) + m * 60000).toISOString().replace('.000Z', 'Z');
const round2 = (x: number) => Math.round(x * 100) / 100;

/** Splits litres per fuel over a tanker's compartments, front to back (BR-31). */
function fillCompartments(
  sizes: readonly number[],
  litres: Map<string, number>,
): { position: number; fuel_type_id: string | null; litres: number }[] {
  const plan = sizes.map((_, i) => ({
    position: i + 1,
    fuel_type_id: null as string | null,
    litres: 0,
  }));
  let next = 0;
  for (const [fuel, total] of litres) {
    let left = total;
    while (left > 0) {
      const slot = plan[next];
      const size = sizes[next];
      if (!slot || size === undefined) throw new Error('Load does not fit the compartments');
      slot.fuel_type_id = fuel;
      slot.litres = Math.min(size, left);
      left -= slot.litres;
      next++;
    }
  }
  return plan;
}

/** Tanker → driver pairing: same home warehouse, ID order (FR-35), as in the MVP trips. */
function driverPairing(): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const wh of WAREHOUSES) {
    const tankers = TANKERS.filter((t) => t.warehouse === wh.warehouse_id)
      .map((t) => t.id)
      .sort();
    const drivers = DRIVERS.filter((d) => d.home_warehouse_id === wh.warehouse_id)
      .map((d) => d.driver_id)
      .sort();
    tankers.forEach((t, i) => {
      const d = drivers[i];
      if (d) pairs.set(t, d);
    });
  }
  return pairs;
}

const tankerSpec = (id: string) => {
  const t = TANKERS.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown tanker ${id}`);
  return t;
};
const stationName = (id: string) => STATIONS.find((s) => s.id === id)?.name ?? id;
const unloading = (litres: number) =>
  UNLOADING_BASE_MIN + (UNLOADING_MIN_PER_1000L * litres) / 1000;

export interface DatasetResult {
  dataset: Dataset;
  sequences: SequenceMaxima;
  history: HistoryResult;
}

type DecisionEntry = Fixtures['decisions'][number];
type MvpTrip = Fixtures['trips'][number];

/** What every plan-building step reads. */
interface BuildContext {
  fx: Fixtures;
  matrix: DistanceMatrixResult;
  sara: string;
  karim: string;
  pairing: Map<string, string>;
  modelVersions: PlanRow['model_versions'];
  resourceOfDay: Map<string, string>;
}

function userIdOf(fx: Fixtures, login: string): string {
  const u = fx.users.find((x) => x.login === login);
  if (!u) throw new Error(`Unknown user ${login}`);
  return u.id;
}

const dataVersion = (day: string) => `dv-${sha(`${REFERENCE_DATE}|${day}|sample-42`).slice(0, 32)}`;

export function buildDataset(): DatasetResult {
  const fx = generateFixtures();
  const matrix = buildState().matrix;
  const history = generateHistory();
  const karim = userIdOf(fx, 'karim.b');
  const ref = referenceTables(fx, matrix);
  const users = userTables(fx);
  const res = resourceTables(fx, karim);
  const plans = planTables({
    fx,
    matrix,
    sara: userIdOf(fx, 'sara.m'),
    karim,
    pairing: driverPairing(),
    modelVersions: { ...fx.demo.model_versions },
    resourceOfDay: res.resourceOfDay,
  });
  const dataset: Dataset = {
    fuel_type: ref.fuel_type,
    warehouse: ref.warehouse,
    station: ref.station,
    tank: ref.tank,
    tanker: ref.tanker,
    tanker_compartment: ref.tanker_compartment,
    driver: ref.driver,
    sales_history: history.sales,
    external_factor: history.external,
    distance_entry: ref.distance_entry,
    app_user: users.app_user,
    parameter: ref.parameter,
    session: users.session,
    login_attempt: users.login_attempt,
    resource_version: res.resource_version,
    tanker_availability: res.tanker_availability,
    driver_availability: res.driver_availability,
    warehouse_stock: res.warehouse_stock,
    forecast: forecastRows(fx),
    plan: plans.plan,
    route: plans.route,
    stop: plans.stop,
    stop_quantity: plans.stop_quantity,
    risk: plans.risk,
    plan_edit: plans.plan_edit,
    decision_log_entry: plans.decision_log_entry,
  };
  return { dataset, sequences: sequenceMaxima(dataset), history };
}

// ---- Reference data (the MVP's values) ----
function referenceTables(fx: Fixtures, matrix: DistanceMatrixResult) {
  const fuel_type = FUEL_TYPES.map((f) => ({ ...f }));
  const warehouse = WAREHOUSES.map((w) => ({
    ...w,
    status: 'active' as const,
    source: 'simulated' as const,
  }));
  const station = fx.stations.map((s) => ({
    station_id: s.station_id,
    name: s.name,
    latitude: s.latitude,
    longitude: s.longitude,
    region: s.region,
    window_open: s.window_open,
    window_close: s.window_close,
    serving_warehouse_id: s.serving_warehouse_id,
    status: s.status,
    source: 'simulated' as const,
  }));
  // ST017 has no level reading: level and reading time both empty (P2-T1 deviation).
  const tank = fx.stations.flatMap((s) =>
    s.tanks.map((t) => ({
      station_id: s.station_id,
      fuel_type_id: t.fuel_type_id,
      capacity_l: t.capacity_l,
      safety_stock_l: t.safety_stock_l,
      current_level_l: t.current_level_l,
      level_updated_at: t.current_level_l === null ? null : DEMO_NOW,
    })),
  );
  const tanker = TANKERS.map((t) => ({
    tanker_id: t.id,
    capacity_l: t.compartments.reduce((a, b) => a + b, 0),
    consumption_l_per_km: t.consumption,
    home_warehouse_id: t.warehouse,
    status: 'active' as const,
    source: 'simulated' as const,
  }));
  const tanker_compartment = TANKERS.flatMap((t) =>
    t.compartments.map((size, i) => ({ tanker_id: t.id, position: i + 1, size_l: size })),
  );
  const driver = DRIVERS.map((d) => ({ ...d, status: 'active' as const }));
  // ALG-09 rows with the one rounding rule shared with the API (@venzini/contracts).
  const distance_entry = toDistanceEntries(matrix).map((r) => ({
    ...r,
    source: 'simulated' as const,
  }));
  const parameter = [
    { key: 'fuel_price_usd_per_l', value: FUEL_PRICE_USD_PER_L, unit: 'USD/L' },
    { key: 'unloading_base_min', value: UNLOADING_BASE_MIN, unit: 'min' },
    { key: 'unloading_min_per_1000l', value: UNLOADING_MIN_PER_1000L, unit: 'min/1000 L' },
  ].map((p) => ({ ...p, valid_from: '2026-01-01T00:00:00Z', changed_by: null }));
  return {
    fuel_type,
    warehouse,
    station,
    tank,
    tanker,
    tanker_compartment,
    driver,
    distance_entry,
    parameter,
  };
}

// ---- Users, sessions, login attempts ----
function userTables(fx: Fixtures) {
  const app_user: AppUserRow[] = fx.users.map((u) => ({
    id: u.id,
    full_name: u.full_name,
    login: u.login,
    role: u.role,
    status: u.status,
    locked_until: u.locked_for_min === null ? null : plusMinutes(DEMO_NOW, u.locked_for_min),
    created_at: u.created_at,
  }));
  const sessionRng = rngFor('v1-sessions');
  const pastSessions: [string, string, string][] = [
    ['nadia.a', '2026-10-30T08:00:00Z', '2026-10-30T08:45:00Z'],
    ['leila.k', '2026-10-31T14:00:00Z', '2026-10-31T15:20:00Z'],
    ['karim.b', '2026-11-01T05:40:00Z', '2026-11-01T14:30:00Z'],
    ['sara.m', '2026-11-01T06:30:00Z', '2026-11-01T16:10:00Z'],
  ];
  const session: SessionRow[] = pastSessions.map(([login, start, end], i) => ({
    id: sessionRng.uuid(),
    user_id: userIdOf(fx, login),
    last_seen_at: plusMinutes(end, -2),
    revoked_at: end,
    ip: `192.0.2.${10 + i}`,
    user_agent: 'Mozilla/5.0 (sample browser)',
    created_at: start,
  }));
  const rania = userIdOf(fx, 'rania.m');
  const login_attempt: LoginAttemptRow[] = [
    ...pastSessions.map(([login, start], i) => ({
      login,
      user_id: userIdOf(fx, login),
      success: true,
      ip: `192.0.2.${10 + i}`,
      at: start,
    })),
    {
      login: 'admin',
      user_id: null,
      success: false,
      ip: '198.51.100.7',
      at: '2026-11-01T20:15:00Z',
    },
    // rania.m: 5 failures in 15 minutes lock the account for 15 minutes (NFR-21), until DEMO_NOW + 12.
    ...[7, 6, 5, 4, 3].map((m) => ({
      login: 'rania.m',
      user_id: rania,
      success: false,
      ip: '192.0.2.40',
      at: plusMinutes(DEMO_NOW, -m),
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return { app_user, session, login_attempt };
}

// ---- Resource versions ----
function resourceTables(fx: Fixtures, karim: string) {
  const resource_version: ResourceVersionRow[] = [];
  const tanker_availability: TankerAvailabilityRow[] = [];
  const driver_availability: DriverAvailabilityRow[] = [];
  const warehouse_stock: WarehouseStockRow[] = [];
  const addResources = (row: ResourceVersionRow, day: string) => {
    const r = fx.resources[day];
    if (!r) throw new Error(`No MVP resources for ${day}`);
    resource_version.push(row);
    const id = row.resource_version_id;
    for (const t of r.tankers)
      tanker_availability.push({
        resource_version_id: id,
        tanker_id: t.tanker_id,
        available: t.available,
      });
    for (const d of r.drivers)
      driver_availability.push({
        resource_version_id: id,
        driver_id: d.driver_id,
        available: d.available,
      });
    for (const s of r.stock)
      warehouse_stock.push({
        resource_version_id: id,
        warehouse_id: s.warehouse_id,
        fuel_type_id: s.fuel_type_id,
        stock_l: s.stock_l,
      });
  };
  const decisionDays = [...new Set(fx.decisions.map((e) => e.delivery_day))].sort();
  const resourceOfDay = new Map<string, string>();
  decisionDays
    .filter((d) => d !== PAST_DAY)
    .forEach((day, i) => {
      const id = `RV-${pad(168 + i, 4)}`;
      resourceOfDay.set(day, id);
      // Past days: a locked copy of the 01 Nov resources, saved the afternoon before.
      addResources(
        {
          resource_version_id: id,
          delivery_day: day,
          version_no: 1,
          saved_by: karim,
          saved_at: localMinutesToIso(addDays(day, -1), 16 * 60),
          locked: true,
        },
        PAST_DAY,
      );
    });
  for (const day of [PAST_DAY, DELIVERY_DAY]) {
    const r = fx.resources[day]!;
    resourceOfDay.set(day, r.resource_version_id);
    addResources(
      {
        resource_version_id: r.resource_version_id,
        delivery_day: day,
        version_no: r.version_no,
        saved_by: r.updated_by.id,
        saved_at: r.updated_at,
        locked: r.locked,
      },
      day,
    );
  }
  return {
    resource_version,
    tanker_availability,
    driver_availability,
    warehouse_stock,
    resourceOfDay,
  };
}

// ---- Forecasts of the demo day (the MVP's fc-sim-1.1.0 values) ----
function forecastRows(fx: Fixtures): ForecastRow[] {
  return fx.forecasts.map((f) => ({
    forecast_id: f.forecast_id,
    station_id: f.station_id,
    fuel_type_id: f.fuel_type_id,
    reference_date: f.reference_date,
    model_version: f.model_version,
    input_version: `in-${sha(JSON.stringify({ actuals: f.recent_actuals, factors: f.factors })).slice(0, 32)}`,
    daily_values: f.daily,
    factors: f.factors,
    overall_confidence: f.overall_confidence,
    baseline: f.baseline,
    baseline_note: f.baseline_note,
    uncertain_reason: f.uncertain_reason,
  }));
}

// ---- Plans, routes, stops, quantities, risks, edits, decision log ----

/** The planning tables, filled in row order, with the generator of fresh route, stop and risk IDs. */
class PlanTables {
  plan: PlanRow[] = [];
  route: RouteRow[] = [];
  stop: StopRow[] = [];
  stop_quantity: StopQuantityRow[] = [];
  risk: RiskRow[] = [];
  plan_edit: PlanEditRow[] = [];
  decision_log_entry: DecisionLogEntryRow[] = [];
  // Fresh IDs for past plans: the MVP reuses R- and S- numbers across plans, which global keys forbid.
  private nextRoute = 13; // R-01…R-06 (PL-2211) and R-07…R-12 (PL-2204 trips) are the MVP's
  private nextStop = 0;
  private nextRisk = 1;

  /** Fresh stop IDs start after the demo day's stops. */
  startFreshStops(): void {
    this.nextStop = Math.max(...this.stop.map((s) => Number(s.stop_id.slice(2)))) + 1;
  }
  newRouteId = () => `R-${pad(this.nextRoute++, 2)}`;
  newStopId = () => `S-${pad(this.nextStop++, 2)}`;
  newRiskId = () => `RK-${pad(this.nextRisk++, 2)}`;
}

function planTables(ctx: BuildContext): PlanTables {
  const t = new PlanTables();
  addOptimalPlan(t, ctx);
  t.startFreshStops();
  addPastPlan(t, ctx);
  addDecisionHistory(t, ctx);
  t.plan.sort(
    (a, b) => a.delivery_day.localeCompare(b.delivery_day) || a.plan_id.localeCompare(b.plan_id),
  );
  return t;
}

/** The demo day: PL-2211, a draft optimal plan, exactly as the MVP shows it. */
function addOptimalPlan(t: PlanTables, ctx: BuildContext): void {
  const view = ctx.fx.optimal.view;
  t.plan.push({
    plan_id: OPTIMAL_PLAN_ID,
    delivery_day: view.plan.delivery_day,
    kind: view.plan.kind,
    parent_plan_id: view.plan.parent_plan_id,
    resource_version_id: view.plan.resource_version_id,
    data_version: dataVersion(DELIVERY_DAY),
    model_versions: ctx.modelVersions,
    status: view.plan.status,
    is_current: true,
    version: view.plan.version,
    time_limited: view.plan.time_limited,
    unserved: view.unserved,
    notes: optimalNotes(ctx.fx),
    total_km: view.plan.totals.km,
    total_minutes: view.plan.totals.minutes,
    total_litres: view.plan.totals.litres,
    total_cost_usd: view.plan.totals.cost_usd,
    created_by: ctx.sara,
    created_at: '2026-11-02T06:30:00Z',
  });
  for (const r of view.routes) addOptimalRoute(t, r);
  for (const rk of view.risks)
    t.risk.push({
      risk_id: rk.risk_id,
      plan_id: OPTIMAL_PLAN_ID,
      type: rk.type,
      severity: rk.severity,
      measured_value: null,
      affected: rk.affected,
      reason: rk.reason,
    });
}

/** The notes of PL-2211: the values behind the lists of its PlanView. */
function optimalNotes(fx: Fixtures): PlanNotes {
  return PlanNotes.parse({
    fallback_forecast: fx.optimal.view.fallback_forecast,
    data_unavailable: fx.optimal.view.data_unavailable.map(({ station_id }) => {
      const tanks = fx.stations.find((s) => s.station_id === station_id)!.tanks;
      return {
        station_id,
        tank_count: tanks.length,
        missing: tanks
          .filter((t) => t.current_level_l === null)
          .map((t) => ({ fuel_type_id: t.fuel_type_id, what: 'tank_level' })),
      };
    }),
  });
}

/** Nothing was noted for the decided plans of the history. */
const NO_NOTES = PlanNotes.parse({});

/** The legs along a path of points: km as stored (2 decimals), whole minutes. */
const segmentsAlong = (matrix: DistanceMatrixResult, path: string[]): RouteRow['segments'] =>
  path.slice(1).map((to, i) => {
    const leg = distanceBetween(matrix, path[i]!, to);
    return { from: path[i]!, to, km: round2(leg.km), minutes: Math.round(leg.minutes) };
  });

function addOptimalRoute(t: PlanTables, r: Fixtures['optimal']['view']['routes'][number]): void {
  t.route.push({
    route_id: r.route_id,
    plan_id: OPTIMAL_PLAN_ID,
    tanker_id: r.tanker_id,
    trip_no: r.trip_no,
    driver_id: r.driver.driver_id,
    color: r.color,
    compartment_plan: r.load.compartments.map((c) => ({
      position: c.position,
      fuel_type_id: c.fuel_type_id,
      litres: c.litres,
    })),
    segments: r.segments,
    est_departure: r.est_departure,
    est_return: r.est_return,
    km: r.totals.km,
    minutes: r.totals.minutes,
    litres: r.totals.litres,
    cost_usd: r.totals.cost_usd,
    actual_departure: null,
    actual_return: null,
    time_gap_min: null,
    trip_status: 'planned',
    cancel_reason: null,
    trip_updated_by: null,
    trip_updated_at: null,
  });
  for (const s of r.stops) {
    t.stop.push({
      stop_id: s.stop_id,
      route_id: r.route_id,
      plan_id: OPTIMAL_PLAN_ID,
      station_id: s.station_id,
      stop_order: s.stop_order,
      est_arrival: s.est_arrival,
      wait_min: s.wait_min,
      priority_rank: s.priority_rank,
      risk_level: s.risk_level,
      hours_to_stockout: s.hours_to_stockout,
      reason: s.reason,
      uncertain: s.uncertain,
      decision_status: s.decision_status,
      decided_at: null,
    });
    for (const q of s.quantities)
      t.stop_quantity.push({
        stop_id: s.stop_id,
        fuel_type_id: q.fuel_type_id,
        recommended_l: q.recommended_l,
        final_l: q.final_l,
      });
  }
}

/** Stations by serving warehouse, in fixture order. */
function stationsByWarehouse(fx: Fixtures): Map<string, string[]> {
  const byWarehouse = new Map<string, string[]>();
  for (const s of fx.stations) {
    if (!s.serving_warehouse_id) continue;
    const list = byWarehouse.get(s.serving_warehouse_id) ?? [];
    list.push(s.station_id);
    byWarehouse.set(s.serving_warehouse_id, list);
  }
  return byWarehouse;
}

const PAST_DECIDED_AT = '2026-10-31T16:30:00Z';

/** 01 Nov: PL-2204, the decided plan of the MVP trips (R-07…R-12), two approved stops per trip. */
function addPastPlan(t: PlanTables, ctx: BuildContext): void {
  const pastRng = rngFor('v1-past-plan');
  const byWarehouse = stationsByWarehouse(ctx.fx);
  const used = new Set<string>();
  const rank = { next: 1 };
  for (const trip of ctx.fx.trips) {
    const spec = tankerSpec(trip.tanker_id);
    const stations = (byWarehouse.get(spec.warehouse) ?? [])
      .filter((s) => !used.has(s))
      .slice(0, 2);
    stations.forEach((s) => used.add(s));
    const loads = stations.map(() => ({
      P95: pastRng.int(30, 60) * 100,
      DIESEL: pastRng.int(30, 60) * 100,
    }));
    addPastTrip(t, ctx, trip, stations, loads, rank);
  }
  const pastRoutes = t.route.filter((r) => r.plan_id === PAST_PLAN_ID);
  t.plan.push({
    plan_id: PAST_PLAN_ID,
    delivery_day: PAST_DAY,
    kind: 'optimal',
    parent_plan_id: null,
    resource_version_id: ctx.resourceOfDay.get(PAST_DAY)!,
    data_version: dataVersion(PAST_DAY),
    model_versions: ctx.modelVersions,
    status: 'decided',
    is_current: true,
    version: 1,
    time_limited: false,
    unserved: [],
    notes: NO_NOTES,
    total_km: round2(pastRoutes.reduce((a, r) => a + r.km, 0)),
    total_minutes: pastRoutes.reduce((a, r) => a + r.minutes, 0),
    total_litres: pastRoutes.reduce((a, r) => a + r.litres, 0),
    total_cost_usd: null,
    created_by: ctx.sara,
    created_at: '2026-10-31T14:00:00Z',
  });
}

/** One MVP trip of 01 Nov: its stops in order, their quantities, then its route row. */
function addPastTrip(
  t: PlanTables,
  ctx: BuildContext,
  trip: MvpTrip,
  stations: string[],
  loads: { P95: number; DIESEL: number }[],
  rank: { next: number },
): void {
  const spec = tankerSpec(trip.tanker_id);
  const perFuel = new Map([
    ['P95', loads.reduce((a, l) => a + l.P95, 0)],
    ['DIESEL', loads.reduce((a, l) => a + l.DIESEL, 0)],
  ]);
  const path = [spec.warehouse, ...stations, spec.warehouse];
  let km = 0;
  let clock = trip.est_departure;
  stations.forEach((s, i) => {
    const leg = distanceBetween(ctx.matrix, path[i]!, s);
    km += leg.km;
    clock = plusMinutes(clock, Math.round(leg.minutes));
    const l = loads[i]!;
    addPastStop(t, trip.route_id, s, i + 1, clock, rank.next++, l);
    clock = plusMinutes(clock, Math.round(unloading(l.P95 + l.DIESEL)));
  });
  km += distanceBetween(ctx.matrix, stations.at(-1) ?? spec.warehouse, spec.warehouse).km;
  const recorded = trip.actual_return ?? trip.actual_departure;
  t.route.push({
    route_id: trip.route_id,
    plan_id: PAST_PLAN_ID,
    tanker_id: trip.tanker_id,
    trip_no: trip.trip_no,
    driver_id: trip.driver.driver_id,
    color: `route-${ctx.fx.trips.indexOf(trip) + 1}`,
    compartment_plan: fillCompartments(spec.compartments, perFuel),
    segments: segmentsAlong(ctx.matrix, path),
    est_departure: trip.est_departure,
    est_return: trip.est_return,
    km: round2(km),
    minutes: minutesBetween(trip.est_departure, trip.est_return),
    litres: [...perFuel.values()].reduce((a, b) => a + b, 0),
    cost_usd: null,
    actual_departure: trip.actual_departure,
    actual_return: trip.actual_return,
    time_gap_min: trip.time_gap_min,
    trip_status: trip.trip_status,
    cancel_reason: trip.cancel_reason,
    trip_updated_by: recorded ? ctx.karim : null,
    trip_updated_at: recorded,
  });
}

function addPastStop(
  t: PlanTables,
  routeId: string,
  stationId: string,
  order: number,
  arrival: string,
  rank: number,
  load: { P95: number; DIESEL: number },
): void {
  const id = t.newStopId();
  t.stop.push({
    stop_id: id,
    route_id: routeId,
    plan_id: PAST_PLAN_ID,
    station_id: stationId,
    stop_order: order,
    est_arrival: arrival,
    wait_min: 0,
    priority_rank: rank,
    risk_level: 'low',
    hours_to_stockout: null,
    reason: `Delivery to ${stationName(stationId)} planned for ${displayDate(PAST_DAY)}.`,
    uncertain: false,
    decision_status: 'approved',
    decided_at: PAST_DECIDED_AT,
  });
  for (const fuel of ['P95', 'DIESEL'] as const)
    t.stop_quantity.push({
      stop_id: id,
      fuel_type_id: fuel,
      recommended_l: load[fuel],
      final_l: load[fuel],
    });
}

/** The decision history: one decided plan per MVP log entry, rebuilt from its snapshot. */
function addDecisionHistory(t: PlanTables, ctx: BuildContext): void {
  const latestOfDay = latestPlanOfDay(ctx.fx.decisions);
  const entries = [...ctx.fx.decisions].sort((a, b) => a.decided_at.localeCompare(b.decided_at));
  for (const e of entries) {
    const isCurrent = e.delivery_day !== PAST_DAY && latestOfDay.get(e.delivery_day) === e.plan_id;
    const base = decidedPlanBase(ctx, e, isCurrent);
    if (e.scope === 'plan') {
      // A plan-level entry only records totals: summary-only plan row (the snapshot is the record).
      const snap = e.original_recommendation as { total_litres: number };
      t.plan.push({ ...base, total_km: 0, total_minutes: 0, total_litres: snap.total_litres });
    } else {
      addDecidedStop(t, ctx, e, base);
    }
    t.decision_log_entry.push(decisionLogRow(e));
  }
}

/** The plan decided last on each delivery day. */
function latestPlanOfDay(decisions: DecisionEntry[]): Map<string, string> {
  const latest = new Map<string, { at: string; plan: string }>();
  for (const e of decisions) {
    const cur = latest.get(e.delivery_day);
    if (!cur || e.decided_at > cur.at)
      latest.set(e.delivery_day, { at: e.decided_at, plan: e.plan_id });
  }
  return new Map([...latest].map(([day, v]) => [day, v.plan]));
}

function decidedPlanBase(ctx: BuildContext, e: DecisionEntry, isCurrent: boolean) {
  return {
    plan_id: e.plan_id,
    delivery_day: e.delivery_day,
    kind: e.was_edited ? ('edited' as const) : ('optimal' as const),
    parent_plan_id: null,
    resource_version_id: ctx.resourceOfDay.get(e.delivery_day)!,
    data_version: dataVersion(e.delivery_day),
    model_versions: ctx.modelVersions,
    status: 'decided' as const,
    is_current: isCurrent,
    version: 1,
    time_limited: false,
    unserved: [],
    notes: NO_NOTES,
    total_cost_usd: e.cost_final,
    created_by: e.manager.id,
    created_at: plusMinutes(e.decided_at, -180),
  };
}

// A type alias, not an interface: it must be assignable from the snapshot's Record<string, unknown>.
type StopSnapshot = {
  station_id: string;
  tanker_id: string;
  est_arrival: string;
  quantities: { fuel_type_id: string; litres: number }[];
};

/** A stop-level entry: a one-stop plan with its route, stop, quantities, risks and edits. */
function addDecidedStop(
  t: PlanTables,
  ctx: BuildContext,
  e: DecisionEntry,
  base: ReturnType<typeof decidedPlanBase>,
): void {
  const orig = e.original_recommendation as StopSnapshot;
  const fin = e.final_version as StopSnapshot;
  const leg = distanceBetween(ctx.matrix, tankerSpec(fin.tanker_id).warehouse, fin.station_id);
  const litres = fin.quantities.reduce((a, q) => a + q.litres, 0);
  const departure = plusMinutes(fin.est_arrival, -Math.round(leg.minutes));
  const back = plusMinutes(fin.est_arrival, Math.round(unloading(litres) + leg.minutes));
  const routeId = t.newRouteId();
  const stopId = t.newStopId();
  t.route.push(decidedRoute(ctx, e, fin, { routeId, departure, back, km: leg.km, litres }));
  t.stop.push({
    stop_id: stopId,
    route_id: routeId,
    plan_id: e.plan_id,
    station_id: fin.station_id,
    stop_order: 1,
    est_arrival: fin.est_arrival,
    wait_min: 0,
    priority_rank: 1,
    risk_level: 'medium',
    hours_to_stockout: null,
    reason: `Delivery to ${stationName(fin.station_id)} on ${displayDate(e.delivery_day)}.`,
    uncertain: false,
    decision_status: e.decision,
    decided_at: e.decided_at,
  });
  for (const q of fin.quantities) {
    const rec = orig.quantities.find((x) => x.fuel_type_id === q.fuel_type_id)?.litres ?? q.litres;
    t.stop_quantity.push({
      stop_id: stopId,
      fuel_type_id: q.fuel_type_id,
      recommended_l: rec,
      final_l: q.litres,
    });
  }
  t.plan.push({
    ...base,
    total_km: round2(2 * leg.km),
    total_minutes: minutesBetween(departure, back),
    total_litres: litres,
  });
  addDecidedRisksAndEdits(t, e, orig, fin, { stopId, routeId });
}

/** The out-and-back route of a stop-level entry; returned when approved, cancelled when rejected. */
function decidedRoute(
  ctx: BuildContext,
  e: DecisionEntry,
  fin: StopSnapshot,
  trip: { routeId: string; departure: string; back: string; km: number; litres: number },
): RouteRow {
  const approved = e.decision === 'approved';
  const home = tankerSpec(fin.tanker_id).warehouse;
  return {
    route_id: trip.routeId,
    plan_id: e.plan_id,
    tanker_id: fin.tanker_id,
    trip_no: 1,
    driver_id: ctx.pairing.get(fin.tanker_id)!,
    color: 'route-1',
    compartment_plan: fillCompartments(
      tankerSpec(fin.tanker_id).compartments,
      new Map(fin.quantities.map((q) => [q.fuel_type_id, q.litres])),
    ),
    segments: segmentsAlong(ctx.matrix, [home, fin.station_id, home]),
    est_departure: trip.departure,
    est_return: trip.back,
    km: round2(2 * trip.km),
    minutes: minutesBetween(trip.departure, trip.back),
    litres: trip.litres,
    cost_usd: null,
    actual_departure: approved ? trip.departure : null,
    actual_return: approved ? trip.back : null,
    time_gap_min: approved ? 0 : null,
    trip_status: approved ? 'returned' : 'cancelled',
    cancel_reason: approved ? null : 'Not dispatched: the manager rejected this delivery',
    trip_updated_by: ctx.karim,
    trip_updated_at: approved ? trip.back : e.decided_at,
  };
}

function addDecidedRisksAndEdits(
  t: PlanTables,
  e: DecisionEntry,
  orig: StopSnapshot,
  fin: StopSnapshot,
  ids: { stopId: string; routeId: string },
): void {
  for (const rs of e.risks_shown as {
    type: string;
    severity: 'low' | 'medium' | 'high';
    reason: string;
  }[])
    t.risk.push({
      risk_id: t.newRiskId(),
      plan_id: e.plan_id,
      type: rs.type,
      severity: rs.severity,
      measured_value: null,
      affected: { stops: [ids.stopId], segments: [], routes: [ids.routeId] },
      reason: rs.reason,
    });
  for (const ed of e.edits as { edit_id: string; kind: PlanEditRow['kind']; at: string }[])
    t.plan_edit.push({
      edit_id: ed.edit_id,
      plan_id: e.plan_id,
      user_id: e.manager.id,
      kind: ed.kind,
      before: [{ station_id: orig.station_id, tanker_id: orig.tanker_id }],
      after: [{ station_id: fin.station_id, tanker_id: fin.tanker_id }],
      created_at: ed.at,
    });
}

function decisionLogRow(e: DecisionEntry): DecisionLogEntryRow {
  return {
    entry_id: e.entry_id,
    decided_at: e.decided_at,
    user_id: e.manager.id,
    scope: e.scope,
    plan_id: e.plan_id,
    // The MVP's stop ID is kept as text: the snapshot is the record (TBL-24).
    stop_id: e.stop_id,
    delivery_day: e.delivery_day,
    station_id: e.station_id,
    decision: e.decision,
    original_recommendation: e.original_recommendation,
    final_version: e.final_version,
    was_edited: e.was_edited,
    edits: e.edits,
    risks_shown: e.risks_shown,
    cost_optimal: e.cost_optimal,
    cost_final: e.cost_final,
    cost_diff_pct: e.cost_diff_pct,
    note: e.note,
    input_versions: e.input_versions,
    correlation_id: e.correlation_id,
  };
}

/** Highest number of each generated ID, so the database sequences continue after the seed. */
function sequenceMaxima(d: Dataset): SequenceMaxima {
  const max = (ids: string[], prefix: string) =>
    Math.max(
      0,
      ...ids
        .filter((id) => id.startsWith(prefix))
        .map((id) => Number(id.slice(prefix.length)))
        .filter(Number.isFinite),
    );
  return {
    resource_version_seq: max(
      d.resource_version.map((r) => r.resource_version_id),
      'RV-',
    ),
    plan_seq: max(
      d.plan.map((p) => p.plan_id),
      'PL-',
    ),
    route_seq: max(
      d.route.map((r) => r.route_id),
      'R-',
    ),
    stop_seq: max(
      d.stop.map((s) => s.stop_id),
      'S-',
    ),
    risk_seq: max(
      d.risk.map((r) => r.risk_id),
      'RK-',
    ),
    plan_edit_seq: max(
      d.plan_edit.map((e) => e.edit_id),
      'E-',
    ),
  };
}

/** SHA-256 of the whole data set; pinned in the tests (same output on every run). */
export function datasetHash(dataset: Dataset): string {
  return sha(JSON.stringify(dataset));
}
