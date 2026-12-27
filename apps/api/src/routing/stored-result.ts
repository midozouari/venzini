// A stored plan as the engine's result again (P7), the opposite of plan-rows.ts, so an edit recalculates, compares
// and checks it with the same code as a new plan. Pure. What the rows do not keep comes from the problem the
// plan was calculated from (plan.inputs): the requested litres, the unloading times and the tanker as it was.
import type { PlanNotes } from '@venzini/contracts';
import { type Cost, costFromStored } from '../cost/engine/cost-calculator';
import { tunisInstant } from '../data/dates';
import { unloadingMinutes } from './engine/network';
import type {
  PlannedRoute,
  PlannedStop,
  RoutingProblem,
  RoutingResult,
  UnservedReason,
} from './engine/routing-types';
import type { NewPlan } from './plan-rows';
import type { StoredPlan, StoredRoute, StoredStop } from './plan-view';

type StoredCause = PlanNotes['unserved_causes'][number]['cause'];

const hundredths = (km: number) => Math.round(km * 100);

/** The database's names as the engine's (plan-rows.ts, storedCause). */
function reasonOf(cause: StoredCause): UnservedReason {
  if (cause.code === 'no_distance' || cause.code === 'set_to_zero') return cause;
  const { code, warehouse_id: warehouseId } = cause;
  if (cause.code !== 'capacity') return { code, warehouseId } as UnservedReason;
  return {
    code: cause.code,
    warehouseId: cause.warehouse_id,
    needL: cause.need_l,
    maxFreeL: cause.max_free_l,
  };
}

export function storedResult(plan: StoredPlan, problem: RoutingProblem): RoutingResult {
  const midnight = tunisInstant(plan.delivery_day, 0).getTime();
  const minuteOf = (at: Date) => (at.getTime() - midnight) / 60_000;
  const requested = new Map(
    problem.stations.flatMap((s) =>
      s.fuels.map((f) => [`${s.stationId}|${f.fuelTypeId}`, f.requestedL] as const),
    ),
  );

  const tankers = new Map(problem.tankers.map((t) => [t.tankerId, t]));

  const stopOf = (s: StoredStop): PlannedStop => {
    const quantities = s.quantities.map((q) => ({
      fuelTypeId: q.fuel_type_id,
      requestedL: requested.get(`${s.station_id}|${q.fuel_type_id}`)!,
      litres: q.final_l,
    }));
    const litres = quantities.reduce((sum, q) => sum + q.litres, 0);
    return {
      stationId: s.station_id,
      order: s.stop_order,
      arrivalMin: minuteOf(s.est_arrival),
      waitMin: s.wait_min,
      unloadMin: unloadingMinutes(litres, problem.params),
      quantities,
    };
  };

  const routeOf = (r: StoredRoute): PlannedRoute => {
    const tanker = tankers.get(r.tanker_id)!;
    const sizes = new Map(tanker.compartments.map((c) => [c.position, c.sizeL]));
    return {
      tankerId: r.tanker_id,
      tripNo: r.trip_no as 1 | 2,
      driverId: r.driver_id,
      warehouseId: tanker.homeWarehouseId,
      departureMin: minuteOf(r.est_departure),
      returnMin: minuteOf(r.est_return),
      kmHundredths: hundredths(r.km),
      minutes: r.minutes,
      litres: r.litres,
      segments: r.segments.map((s) => ({
        from: s.from,
        to: s.to,
        kmHundredths: hundredths(s.km),
        minutes: s.minutes,
      })),
      compartments: r.compartment_plan.map((c) => ({
        position: c.position,
        sizeL: sizes.get(c.position)!,
        fuelTypeId: c.fuel_type_id,
        litres: c.litres,
      })),
      stops: r.stops.map(stopOf),
      cost: r.cost_usd === null ? null : costFromStored(r.cost_usd),
    };
  };

  const routes = plan.routes.map(routeOf);
  return {
    routes,
    unserved: plan.notes.unserved_causes.map((u) => ({
      stationId: u.station_id,
      fuelTypeId: u.fuel_type_id,
      reason: reasonOf(u.cause),
    })),
    fallbacks: plan.notes.warehouse_fallbacks.map((f) => ({
      stationId: f.station_id,
      fuelTypeId: f.fuel_type_id,
      warehouseId: f.warehouse_id,
      nearestWarehouseId: f.nearest_warehouse_id,
    })),
    unpairedTankers: plan.notes.unpaired_tankers,
    totals: {
      kmHundredths: hundredths(plan.total_km),
      minutes: plan.total_minutes,
      litres: plan.total_litres,
    },
    cost: totalCost(plan.total_cost_usd, routes),
    costFlag: plan.notes.cost_missing.length > 0 ? 'ERR-DATA-03' : null,
    // Not stored: they describe the search, not the plan.
    stats: { evaluations: 0, timeLimited: plan.time_limited },
  };
}

/** The stored total, shown as the sum of the shown route costs (AC-16). */
function totalCost(storedUsd: number | null, routes: readonly PlannedRoute[]): Cost | null {
  if (storedUsd === null) return null;
  const cents = routes.reduce((sum, r) => sum + (r.cost?.cents ?? 0), 0);
  return { ...costFromStored(storedUsd), cents, shownUsd: cents / 100 };
}

/** A stored plan as rows to write again: without its IDs, and without what is read from other tables. */
export function storedRows(plan: StoredPlan): NewPlan {
  const { time_limited, unserved, notes, total_km, total_minutes, total_litres, total_cost_usd } =
    plan;
  return {
    time_limited,
    unserved,
    notes,
    total_km,
    total_minutes,
    total_litres,
    total_cost_usd,
    routes: plan.routes.map(
      ({
        route_id: _route,
        driver_name: _driver,
        home_warehouse_id: _home,
        compartment_sizes: _sizes,
        stops,
        ...route
      }) => ({
        ...route,
        stops: stops.map(({ stop_id: _stop, station_name: _name, ...stop }) => stop),
      }),
    ),
  };
}
