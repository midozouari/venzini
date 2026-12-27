// PlanValidator, stock: BR-08, the closest warehouse (BR-17), safety stock (BR-05), and what the plan says
// about it (TPL-FB-01, FR-38).
import type { FuelRequest, PlannedRoute, RoutingStation } from '../routing-types';
import { canHold } from './loads';
import type { Report } from './violation';
import { STEP, text, sum, type View, requested, wanted } from './view';

/** BR-08: per warehouse and fuel, the plan loads no more than the stock. */
export function checkStock(v: View, report: Report) {
  const fuels = new Set(v.problem.stations.flatMap((s) => s.fuels.map((f) => f.fuelTypeId)));
  for (const w of v.problem.warehouses)
    for (const fuel of fuels)
      if (v.remainingAtEnd(w.warehouseId, fuel) < 0)
        report('BR-08', `${w.warehouseId} ${fuel}: loads above stock`);
}

/** Most urgent first: fewest hours to stockout (null = lasts the week, last), then most litres, then ID. */
function urgency(a: FuelRequest, b: FuelRequest): number {
  const ha = a.hoursToStockout ?? Infinity;
  const hb = b.hoursToStockout ?? Infinity;
  if (ha !== hb) return ha < hb ? -1 : 1;
  return b.requestedL - a.requestedL || text(a.fuelTypeId, b.fuelTypeId);
}

/**
 * Could this warehouse, not the one used, still serve the station with this fuel? It needs 100 L of the fuel, or its
 * fixed litres, and every fixed fuel of the station in full: the station gets them whole, from one place (P7).
 */
const couldServe = (v: View, w: string, station: RoutingStation, fuel: FuelRequest) =>
  v.remainingAtEnd(w, fuel.fuelTypeId) >= (fuel.fixedL ?? STEP) &&
  station.fuels.every((f) => !f.fixedL || v.remainingAtEnd(w, f.fuelTypeId) >= f.fixedL);

/** BR-17: no fuel more urgent than the deciding one is left at a warehouse that could serve the station. */
function checkMoreUrgent(
  v: View,
  station: RoutingStation,
  used: string,
  urgent: FuelRequest[],
  report: Report,
) {
  for (const fuel of urgent)
    if (
      v.problem.warehouses.some(({ warehouseId: w }) =>
        // The warehouse used has already given the fixed litres.
        w === used ? v.remainingAtEnd(w, fuel.fuelTypeId) >= STEP : couldServe(v, w, station, fuel),
      )
    )
      report('BR-17', `${station.stationId}: ${fuel.fuelTypeId} is more urgent and still in stock`);
}

/** BR-17: no warehouse closer than the one used still has the deciding fuel. */
function checkCloser(
  v: View,
  station: RoutingStation,
  used: string,
  fuel: FuelRequest,
  report: Report,
) {
  const order = v.closestFirst(station.stationId);
  const at = order.indexOf(used);
  for (const w of at < 0 ? order : order.slice(0, at))
    if (couldServe(v, w, station, fuel))
      report('BR-17', `${station.stationId}: ${w} is closer and has ${fuel.fuelTypeId}`);
}

/**
 * BR-17 (rule a): the deciding fuel is the most urgent requested fuel delivered; every more urgent fuel had no
 * stock anywhere, and every warehouse closer than the one used has less than 100 L of the deciding fuel.
 * Judged on the stock left at the end of the plan: the search gives stock back only when every decision that
 * needed the warehouse to be empty still holds.
 */
export function checkClosest(v: View, report: Report) {
  for (const [stationId, stops] of v.deliveries()) {
    const station = v.stations.get(stationId);
    if (!station) continue;
    const { route, litres } = stops[0]!;
    const ordered = requested(station).toSorted(urgency);
    const deciding = ordered.findIndex((f) => (litres.get(f.fuelTypeId) ?? 0) > 0);
    if (deciding < 0) continue;
    checkMoreUrgent(v, station, route.warehouseId, ordered.slice(0, deciding), report);
    checkCloser(v, station, route.warehouseId, ordered[deciding]!, report);
  }
}

/** Can one tanker of the warehouse hold the whole request? */
const oneTankerHolds = (v: View, warehouseId: string, request: readonly number[]) =>
  v.problem.tankers
    .filter((t) => t.homeWarehouseId === warehouseId)
    .some((t) =>
      canHold(
        t.compartments.map((c) => c.sizeL),
        request,
      ),
    );

/** The day-end levels of a fully delivered tank stay above safety stock, within the 100 L rounding of Eq. 17. */
function keepsSafety(f: FuelRequest, delivered: number): boolean {
  const need = f.safetyStockL + sum([...f.forecastL]) - f.levelL;
  if (need > f.capacityL - f.levelL) return true; // the tank's size limits the refill (BR-04 first)
  let level = f.levelL + delivered;
  for (const demand of f.forecastL) {
    level -= demand;
    if (level < f.safetyStockL - (STEP - 1)) return false;
  }
  return true;
}

/** A reduced delivery is explained by the stock running out, the tanker size, or an unserved row (FR-38). */
function reductionExplained(
  v: View,
  stationId: string,
  route: PlannedRoute,
  fuels: FuelRequest[],
  f: FuelRequest,
  got: number,
) {
  if (v.remainingAtEnd(route.warehouseId, f.fuelTypeId) < STEP) return true;
  if (!oneTankerHolds(v, route.warehouseId, fuels.map(wanted))) return true;
  return (
    got === 0 &&
    v.result.unserved.some((u) => u.stationId === stationId && u.fuelTypeId === f.fuelTypeId)
  );
}

/** BR-05 / FR-30: full quantity keeping the safety stock, or a reduction the stock or the tanker size explains. */
export function checkSafety(v: View, report: Report) {
  for (const [stationId, stops] of v.deliveries()) {
    const station = v.stations.get(stationId);
    if (!station) continue;
    const { route, litres } = stops[0]!;
    const fuels = requested(station);
    // The manager chose the fixed litres, so the safety stock is not checked for them (FR-59).
    for (const f of fuels.filter((x) => x.fixedL === undefined)) {
      const got = litres.get(f.fuelTypeId) ?? 0;
      const label = `${stationId} ${f.fuelTypeId}`;
      if (got === f.requestedL && !keepsSafety(f, got))
        report('BR-05', `${label} falls below safety stock`);
      else if (got !== f.requestedL && !reductionExplained(v, stationId, route, fuels, f, got))
        report('BR-05', `${label}: ${got} of ${f.requestedL} L without a reason`);
    }
  }
}

/** TPL-FB-01: delivered from that warehouse, and every closer warehouse (the nearest included) has none left. */
export function checkFallbacks(v: View, report: Report) {
  const deliveries = v.deliveries();
  for (const fb of v.result.fallbacks) {
    const stop = deliveries.get(fb.stationId)?.[0];
    const order = v.closestFirst(fb.stationId);
    const closer = order.slice(0, Math.max(0, order.indexOf(fb.warehouseId)));
    const ok =
      stop !== undefined &&
      stop.route.warehouseId === fb.warehouseId &&
      (stop.litres.get(fb.fuelTypeId) ?? 0) > 0 &&
      order[0] === fb.nearestWarehouseId &&
      closer.length > 0 &&
      closer.every((w) => v.remainingAtEnd(w, fb.fuelTypeId) < STEP);
    if (!ok)
      report(
        'TPL-FB-01',
        `${fb.stationId} ${fb.fuelTypeId}: "${fb.nearestWarehouseId} has none left" is not true`,
      );
  }
}

/**
 * FR-38: a no_stock reason is true at the end of the plan. With a warehouse named, that one has less than 100 L
 * of the fuel left; with none named, every warehouse has.
 */
export function checkNoStock(v: View, report: Report) {
  for (const { stationId, fuelTypeId, reason } of v.result.unserved) {
    if (reason.code !== 'no_stock') continue;
    const named = reason.warehouseId;
    const said = named === null ? v.problem.warehouses.map((w) => w.warehouseId) : [named];
    for (const w of said)
      if (v.remainingAtEnd(w, fuelTypeId) >= STEP)
        report('FR-38', `${stationId} ${fuelTypeId}: no_stock, but ${w} still has it`);
  }
}
