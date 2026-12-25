// From the routing engine's result to the rows of a new plan (TBL-18 to TBL-21). Pure.
// Times become instants of the delivery day in Tunis time; distances become km with 2 decimals; costs keep
// their 3 stored decimals. The sentences of the stops and unserved fuels are filled here (FR-27, FR-38).
import { type Compartment, isUncertain, type PlanNotes, type PlanView } from '@venzini/contracts';
import type { z } from 'zod';
import { tunisInstant } from '../data/dates';
import { unservedReason } from '../explanation/plan-reasons';
import { stopReason } from '../explanation/risk-reasons';
import type { TankForecast } from '../forecast/forecast.service';
import { shownHours, tankKey } from '../risk/network-view';
import type { PlannedRoute, PlannedStop, RoutingResult } from './engine/routing-types';
import type { PlanningInputs, PlanningProblem } from './planning-problem';

export type StoredCompartment = Omit<z.infer<typeof Compartment>, 'size_l'>;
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
> {
  est_arrival: Date;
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

export function planRows(
  inputs: PlanningInputs,
  planning: PlanningProblem,
  forecasts: readonly TankForecast[],
  result: RoutingResult,
): NewPlan {
  const { day } = inputs;
  const fuelName = new Map(inputs.fuels.map((f) => [f.fuel_type_id, f.name]));
  const nameOf = (fuel: string) => fuelName.get(fuel) ?? fuel;
  const fuelOrder = new Map(inputs.fuels.map((f, i) => [f.fuel_type_id, i]));
  const forecastOf = new Map(forecasts.map((f) => [tankKey(f.stationId, f.fuelTypeId), f]));
  const colorOf = new Map(
    inputs.tankers.map((t, i) => [t.tanker_id, `route-${(i % COLORS) + 1}` as RouteView['color']]),
  );
  /** The delivered fuels of a stop with their forecasts: every one was made, or it had no request. */
  const deliveredForecasts = (stop: PlannedStop) =>
    stop.quantities.flatMap((q) => {
      const f = forecastOf.get(tankKey(stop.stationId, q.fuelTypeId));
      return f?.forecastL ? [f] : [];
    });

  const stopRow = (stop: PlannedStop): NewStop => {
    const risk = planning.shown.get(stop.stationId)!;
    return {
      station_id: stop.stationId,
      stop_order: stop.order,
      est_arrival: tunisInstant(day, stop.arrivalMin),
      wait_min: stop.waitMin,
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
      uncertain: deliveredForecasts(stop).some((f) => isUncertain(f.confidence)),
      quantities: [...stop.quantities]
        .sort((a, b) => fuelOrder.get(a.fuelTypeId)! - fuelOrder.get(b.fuelTypeId)!)
        .map((q) => ({
          fuel_type_id: q.fuelTypeId,
          recommended_l: q.litres,
          final_l: q.litres,
        })),
    };
  };

  const routeRow = (r: PlannedRoute): NewRoute => ({
    tanker_id: r.tankerId,
    trip_no: r.tripNo,
    driver_id: r.driverId,
    color: colorOf.get(r.tankerId)!,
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
    stops: r.stops.map(stopRow),
  });

  return {
    time_limited: result.stats.timeLimited,
    unserved: result.unserved.map((u) => {
      const risk = planning.tankRisks.get(tankKey(u.stationId, u.fuelTypeId))!;
      return {
        station_id: u.stationId,
        fuel_type_id: u.fuelTypeId,
        risk_level: risk.riskLevel,
        hours_to_stockout: shown(risk.hoursToStockout),
        reason: unservedReason(u.reason, nameOf(u.fuelTypeId)),
      };
    }),
    notes: notesOf(planning, result, deliveredForecasts),
    total_km: result.totals.kmHundredths / 100,
    total_minutes: result.totals.minutes,
    total_litres: result.totals.litres,
    total_cost_usd: result.cost?.storedUsd ?? null,
    routes: result.routes.map(routeRow),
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
        .filter((q) => q.litres < q.requestedL)
        .map((q) => ({
          station_id: s.stationId,
          fuel_type_id: q.fuelTypeId,
          requested_l: q.requestedL,
          delivered_l: q.litres,
        })),
    ),
    unpaired_tankers: [...result.unpairedTankers],
    cost_missing: [
      ...(problem.params.fuelPriceUsdPerL === null ? [{ what: 'fuel_price' as const }] : []),
      ...planned
        .filter((t) => consumption.get(t) === null)
        .map((tanker_id) => ({ what: 'consumption' as const, tanker_id })),
    ],
  };
}
