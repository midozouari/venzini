// The routes of a PlanView and of an engine result in one shape, to compare every field of what is shown with what
// was calculated (P6-T5, P7).
import type { PlanView } from '@venzini/contracts';
import type { RoutingResult } from '../../src/routing/engine/routing-types';
import { DAY } from './plan-suite';

/** Minutes after 00:00 Tunis time (UTC+01:00) of the delivery day. */
export const tunisMin = (iso: string, day = DAY) =>
  (Date.parse(iso) - Date.parse(`${day}T00:00:00+01:00`)) / 60_000;

export const routeFields = (view: PlanView) =>
  view.routes.map((r) => ({
    tankerId: r.tanker_id,
    tripNo: r.trip_no,
    driverId: r.driver.driver_id,
    warehouseId: r.home_warehouse_id,
    departureMin: tunisMin(r.est_departure),
    returnMin: tunisMin(r.est_return),
    kmHundredths: Math.round(r.totals.km * 100),
    minutes: r.totals.minutes,
    litres: r.totals.litres,
    shownUsd: r.totals.cost_usd,
    segments: r.segments.map((g) => ({ ...g, km: Math.round(g.km * 100) })),
    compartments: r.load.compartments,
    stops: r.stops.map((x) => ({
      stationId: x.station_id,
      order: x.stop_order,
      arrivalMin: tunisMin(x.est_arrival),
      waitMin: x.wait_min,
      quantities: Object.fromEntries(x.quantities.map((q) => [q.fuel_type_id, q.final_l])),
    })),
  }));

export const engineFields = (result: RoutingResult) =>
  result.routes.map((r) => ({
    tankerId: r.tankerId,
    tripNo: r.tripNo,
    driverId: r.driverId,
    warehouseId: r.warehouseId,
    departureMin: r.departureMin,
    returnMin: r.returnMin,
    kmHundredths: r.kmHundredths,
    minutes: r.minutes,
    litres: r.litres,
    shownUsd: r.cost!.shownUsd,
    segments: r.segments.map((g) => ({
      from: g.from,
      to: g.to,
      km: g.kmHundredths,
      minutes: g.minutes,
    })),
    compartments: r.compartments.map((c) => ({
      position: c.position,
      size_l: c.sizeL,
      fuel_type_id: c.fuelTypeId,
      litres: c.litres,
    })),
    stops: r.stops.map((x) => ({
      stationId: x.stationId,
      order: x.order,
      arrivalMin: x.arrivalMin,
      waitMin: x.waitMin,
      quantities: Object.fromEntries(x.quantities.map((q) => [q.fuelTypeId, q.litres])),
    })),
  }));
