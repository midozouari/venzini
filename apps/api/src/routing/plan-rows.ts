// From the routing engine's result to the rows of a new plan (TBL-18 to TBL-21). Pure.
// Times become instants of the delivery day in Tunis time; distances become km with 2 decimals; costs keep
// their 3 stored decimals. The sentences of the stops and unserved fuels are filled here (FR-27, FR-38).
import { type Compartment, isUncertain, type PlanNotes, type PlanView } from '@venzini/contracts';
import type { z } from 'zod';
import { tunisInstant } from '../data/dates';
import { notDispatchedReason, unservedReason } from '../explanation/plan-reasons';
import { stopReason } from '../explanation/risk-reasons';
import type { TankForecast } from '../forecast/forecast.service';
import { shownHours, tankKey } from '../risk/network-view';
import { tripKey } from './engine/network';
import type {
  PlannedRoute,
  PlannedStop,
  RoutingResult,
  UnservedFuel,
  UnservedReason,
} from './engine/routing-types';
import { NO_CONSTRAINTS, type PlanConstraints } from './plan-inputs';
import type { PlanningInputs, PlanningProblem } from './planning-problem';

type StoredCompartment = Omit<z.infer<typeof Compartment>, 'size_l'>;
type RouteView = PlanView['routes'][number];
type StopView = RouteView['stops'][number];

export interface NewStop extends Pick<
  StopView,
  | 'station_id'
  | 'stop_order'
  | 'wait_min'
  | 'priority_rank'
  | 'risk_level'
  | 'hours_to_stockout'
  | 'reason'
  | 'uncertain'
  | 'quantities'
  | 'decision_status'
> {
  est_arrival: Date;
  decided_at: Date | null;
}

export interface NewRoute extends Pick<RouteView, 'tanker_id' | 'trip_no' | 'color' | 'segments'> {
  driver_id: string;
  compartment_plan: StoredCompartment[];
  est_departure: Date;
  est_return: Date;
  km: number;
  minutes: number;
  litres: number;
  cost_usd: number | null;
  stops: NewStop[];
}

export interface NewPlan {
  time_limited: boolean;
  unserved: PlanView['unserved'];
  notes: PlanNotes;
  total_km: number;
  total_minutes: number;
  total_litres: number;
  total_cost_usd: number | null;
  routes: NewRoute[];
}

/** The 8 route colors (FR-53). One per tanker, so its two trips look alike; a 9th tanker reuses the first. */
const COLORS = 8;

const shown = (hours: number | null) => (hours === null ? null : shownHours(hours));

/** What the engine calculated for a stop; the rest of its row describes the station. */
const stopFigures = (day: string, stop: PlannedStop) => ({
  stop_order: stop.order,
  est_arrival: tunisInstant(day, stop.arrivalMin),
  wait_min: stop.waitMin,
});

/** What the engine calculated for a trip, its stops left out. */
const routeFigures = (day: string, r: PlannedRoute) => ({
  compartment_plan: r.compartments.map((c) => ({
    position: c.position,
    fuel_type_id: c.fuelTypeId,
    litres: c.litres,
  })),
  segments: r.segments.map((s) => ({
    from: s.from,
    to: s.to,
    km: s.kmHundredths / 100,
    minutes: s.minutes,
  })),
  est_departure: tunisInstant(day, r.departureMin),
  est_return: tunisInstant(day, r.returnMin),
  km: r.kmHundredths / 100,
  minutes: r.minutes,
  litres: r.litres,
  cost_usd: r.cost?.storedUsd ?? null,
});

const planFigures = (result: RoutingResult) => ({
  total_km: result.totals.kmHundredths / 100,
  total_minutes: result.totals.minutes,
  total_litres: result.totals.litres,
  total_cost_usd: result.cost?.storedUsd ?? null,
});

/** The names, orders, colors and forecasts the rows of a new plan need. */
function describer(
  inputs: PlanningInputs,
  planning: PlanningProblem,
  forecasts: readonly TankForecast[],
  constraints: PlanConstraints,
) {
  /** The system's own litres of the fuels the manager set, as they were before the first change (TBL-21). */
  const recommended = new Map(
    constraints.fixed.map((f) => [tankKey(f.station_id, f.fuel_type_id), f.recommended_l]),
  );
  const fuelName = new Map(inputs.fuels.map((f) => [f.fuel_type_id, f.name]));
  const fuelOrder = new Map(inputs.fuels.map((f, i) => [f.fuel_type_id, i]));
  const forecastOf = new Map(forecasts.map((f) => [tankKey(f.stationId, f.fuelTypeId), f]));
  const colors = new Map(
    inputs.tankers.map((t, i) => [t.tanker_id, `route-${(i % COLORS) + 1}` as RouteView['color']]),
  );
  /** The delivered fuels of a stop with their forecasts: every one was made, or it had no request. */
  const deliveredForecasts = (stop: PlannedStop) =>
    stop.quantities.flatMap((q) => {
      if (q.litres === 0) return []; // set to 0 by the manager
      const f = forecastOf.get(tankKey(stop.stationId, q.fuelTypeId));
      return f?.forecastL ? [f] : [];
    });
  return {
    deliveredForecasts,
    colorOf: (tankerId: string) => colors.get(tankerId)!,
    /** Why the station is served, and what it gets. */
    stop: (stop: PlannedStop) => {
      const risk = planning.shown.get(stop.stationId)!;
      return {
        station_id: stop.stationId,
        priority_rank: risk.rank,
        risk_level: risk.riskLevel,
        hours_to_stockout: shown(risk.hoursToStockout),
        reason: stopReason({
          stationId: stop.stationId,
          riskLevel: risk.riskLevel,
          hours: risk.hoursToStockout,
          fuelName: fuelName.get(risk.urgent.fuelTypeId) ?? null,
          levelL: risk.urgent.levelL,
        }),
        decision_status: 'pending' as const,
        decided_at: null,
        uncertain: deliveredForecasts(stop).some((f) => isUncertain(f.confidence)),
        quantities: [...stop.quantities]
          .sort((a, b) => fuelOrder.get(a.fuelTypeId)! - fuelOrder.get(b.fuelTypeId)!)
          .map((q) => ({
            fuel_type_id: q.fuelTypeId,
            recommended_l: recommended.get(tankKey(stop.stationId, q.fuelTypeId)) ?? q.litres,
            final_l: q.litres,
          })),
      };
    },
    unserved: ({ stationId, fuelTypeId, reason }: UnservedFuel) => {
      const risk = planning.tankRisks.get(tankKey(stationId, fuelTypeId))!;
      return {
        station_id: stationId,
        fuel_type_id: fuelTypeId,
        risk_level: risk.riskLevel,
        hours_to_stockout: shown(risk.hoursToStockout),
        reason: unservedReason(reason, fuelName.get(fuelTypeId) ?? fuelTypeId),
      };
    },
  };
}

/** FR-82: the rejected stations stay listed in every next plan, with their own sentence (TPL-UNS-02). */
const rejectedRows = ({ rejected }: PlanConstraints): PlanView['unserved'] =>
  rejected.flatMap(({ station_id, risk_level, hours_to_stockout, fuel_type_ids }) =>
    fuel_type_ids.map((fuel_type_id) => ({
      station_id,
      fuel_type_id,
      risk_level,
      hours_to_stockout,
      reason: notDispatchedReason(),
    })),
  );

export function planRows(
  inputs: PlanningInputs,
  planning: PlanningProblem,
  forecasts: readonly TankForecast[],
  result: RoutingResult,
  constraints = NO_CONSTRAINTS,
): NewPlan {
  const { day } = inputs;
  const describe = describer(inputs, planning, forecasts, constraints);
  return {
    time_limited: result.stats.timeLimited,
    unserved: [...result.unserved.map(describe.unserved), ...rejectedRows(constraints)],
    notes: notesOf(planning, result, describe.deliveredForecasts),
    ...planFigures(result),
    routes: result.routes.map((r) => ({
      tanker_id: r.tankerId,
      trip_no: r.tripNo,
      driver_id: r.driverId,
      color: describe.colorOf(r.tankerId),
      ...routeFigures(day, r),
      stops: r.stops.map((s) => ({ ...describe.stop(s), ...stopFigures(day, s) })),
    })),
  };
}

/**
 * The rows of an edited plan: the figures of the recalculated trips on the rows of the plan it was edited
 * from. A move changes no quantity, reason, driver or note (BR-12), so the rest is copied.
 */
export function editedRows(day: string, plan: NewPlan, edited: RoutingResult): NewPlan {
  const stops = new Map(plan.routes.flatMap((r) => r.stops.map((s) => [s.station_id, s])));
  const routes = new Map(plan.routes.map((r) => [tripKey(r.tanker_id, r.trip_no), r]));
  const { time_limited, unserved, notes } = plan;
  return {
    time_limited,
    unserved,
    notes,
    ...planFigures(edited),
    routes: edited.routes.map((r) => ({
      ...routes.get(tripKey(r.tankerId, r.tripNo))!,
      ...routeFigures(day, r),
      stops: r.stops.map((s) => ({ ...stops.get(s.stationId)!, ...stopFigures(day, s) })),
    })),
  };
}

type StoredCause = PlanNotes['unserved_causes'][number]['cause'];

/** The engine's reason with the names of the database; PlanNotes checks it when it is written. */
function storedCause(reason: UnservedReason): StoredCause {
  if (reason.code === 'no_distance' || reason.code === 'set_to_zero') return { code: reason.code };
  // A plan that leaves fixed litres out is refused, never stored.
  if (reason.code === 'short_stock') throw new Error('Fixed litres are missing from the plan');
  const { code, warehouseId: warehouse_id } = reason;
  if (reason.code !== 'capacity') return { code, warehouse_id } as StoredCause;
  return {
    code: reason.code,
    warehouse_id: reason.warehouseId,
    need_l: reason.needL,
    max_free_l: reason.maxFreeL,
  };
}

type MadeForecast = Extract<TankForecast, { forecastId: string }>;

/** plan.notes: codes and values only; the sentences are made when the plan is read (Entry 119). */
function notesOf(
  { problem, dataUnavailable }: PlanningProblem,
  result: RoutingResult,
  deliveredForecasts: (stop: PlannedStop) => MadeForecast[],
): PlanNotes {
  const stops = result.routes.flatMap((r) => r.stops);
  const consumption = new Map(problem.tankers.map((t) => [t.tankerId, t.consumptionLPerKm]));
  // Litres the manager set are a choice, not a shortage (FR-33).
  const fixed = new Set(
    problem.stations.flatMap((s) =>
      s.fuels.filter((f) => f.fixedL !== undefined).map((f) => tankKey(s.stationId, f.fuelTypeId)),
    ),
  );
  const planned = [...new Set(result.routes.map((r) => r.tankerId))];
  return {
    fallback_forecast: stops.flatMap((s) =>
      deliveredForecasts(s)
        .filter((f) => f.baseline === 'similar_stations')
        .map((f) => ({
          station_id: f.stationId,
          fuel_type_id: f.fuelTypeId,
          confidence: f.confidence,
        })),
    ),
    data_unavailable: dataUnavailable,
    warehouse_fallbacks: result.fallbacks.map((f) => ({
      station_id: f.stationId,
      fuel_type_id: f.fuelTypeId,
      warehouse_id: f.warehouseId,
      nearest_warehouse_id: f.nearestWarehouseId,
    })),
    partly_served: stops.flatMap((s) =>
      s.quantities
        .filter((q) => q.litres < q.requestedL && !fixed.has(tankKey(s.stationId, q.fuelTypeId)))
        .map((q) => ({
          station_id: s.stationId,
          fuel_type_id: q.fuelTypeId,
          requested_l: q.requestedL,
          delivered_l: q.litres,
        })),
    ),
    unpaired_tankers: [...result.unpairedTankers],
    unserved_causes: result.unserved.map((u) => ({
      station_id: u.stationId,
      fuel_type_id: u.fuelTypeId,
      cause: storedCause(u.reason),
    })),
    cost_missing: [
      ...(problem.params.fuelPriceUsdPerL === null ? [{ what: 'fuel_price' as const }] : []),
      ...planned
        .filter((t) => consumption.get(t) === null)
        .map((tanker_id) => ({ what: 'consumption' as const, tanker_id })),
    ],
  };
}
