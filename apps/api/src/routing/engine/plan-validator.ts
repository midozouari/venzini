// PlanValidator (SDD module table, ALG-04 step 10; FR-29, FR-31 to FR-36, FR-78, AC-16, AIC-03). The fail-safe
// check of every generated plan: a plan with any violation is withheld (ERR-SYS-02).
//
// Independent on purpose: this file imports only the shared types. It never calls the planner's code
// (network, allocation, compartments, construction, time estimator, cost calculator); it recomputes times,
// loads, distances, stock, the closest warehouse and the costs itself, from the problem alone. A test checks
// the imports (plan-validator.spec.ts).
import type {
  FuelRequest,
  PlannedRoute,
  PlannedStop,
  RoutingProblem,
  RoutingResult,
  RoutingStation,
  RoutingTanker,
  StopQuantityResult,
} from './routing-types';

export type ViolationRule =
  | 'BR-04' // free storage
  | 'BR-05' // safety stock when resources allow
  | 'BR-06' // tanker capacity
  | 'BR-07' // delivery window
  | 'BR-08' // warehouse stock
  | 'BR-17' // closest warehouse with stock of the deciding fuel
  | 'BR-18' // home warehouse and its driver
  | 'BR-23' // trips and depot hours
  | 'BR-24' // one stop per station
  | 'BR-25' // closed route, return leg counted
  | 'BR-31' // compartments
  | 'FR-35' // tanker-driver pairs
  | 'FR-38' // a "no stock" reason is true
  | 'FR-78' // estimated times
  | 'AC-16' // totals and costs
  | 'QTY' // quantities: requested fuels, whole 100 L, above 0
  | 'COMPLETE' // every requested fuel delivered or listed unserved
  | 'TPL-FB-01'; // a fallback is listed only when the nearest warehouse has none left

export interface Violation {
  rule: ViolationRule;
  detail: string;
}

export interface PlanValidator {
  check(problem: RoutingProblem, result: RoutingResult): Violation[];
}

// The validator's own copies of the fixed SDD values (BR-23, Eq. 22; TBL-21).
const OPEN = 5 * 60;
const CLOSE = 22 * 60;
const RELOAD = 30;
const STEP = 100;

type Report = (rule: ViolationRule, detail: string) => void;

const text = (a: string, b: string) => a.localeCompare(b);
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** Read-only lookups over the problem and the result. */
class View {
  readonly stations = new Map<string, RoutingStation>();
  readonly tankers;
  private readonly index: Map<string, number>;

  constructor(
    readonly problem: RoutingProblem,
    readonly result: RoutingResult,
  ) {
    for (const s of problem.stations) this.stations.set(s.stationId, s);
    this.tankers = new Map(problem.tankers.map((t) => [t.tankerId, t]));
    this.index = new Map(problem.matrix.points.map((p, i) => [p, i]));
  }

  has(point: string) {
    return this.index.has(point);
  }

  km(a: string, b: string) {
    return this.problem.matrix.kmHundredths[this.index.get(a)!]![this.index.get(b)!]!;
  }

  min(a: string, b: string) {
    return this.problem.matrix.minutes[this.index.get(a)!]![this.index.get(b)!]!;
  }

  stockOf(w: string, fuel: string) {
    const wh = this.problem.warehouses.find((x) => x.warehouseId === w);
    return wh?.stock.find((s) => s.fuelTypeId === fuel)?.stockL ?? 0;
  }

  /** Litres of a fuel loaded at a warehouse over the whole plan. */
  loaded(w: string, fuel: string) {
    return sum(
      this.result.routes
        .filter((r) => r.warehouseId === w)
        .flatMap((r) => r.stops.flatMap((s) => s.quantities))
        .filter((q) => q.fuelTypeId === fuel)
        .map((q) => q.litres),
    );
  }

  remainingAtEnd(w: string, fuel: string) {
    return this.stockOf(w, fuel) - this.loaded(w, fuel);
  }

  /** Warehouses with distances by road distance to the station, ties by warehouse ID. */
  closestFirst(stationId: string): string[] {
    return this.problem.warehouses
      .map((w) => w.warehouseId)
      .filter((w) => this.has(w))
      .sort((a, b) => this.km(a, stationId) - this.km(b, stationId) || text(a, b));
  }

  /** Where each station is delivered: route and litres per fuel. */
  deliveries(): Map<string, { route: PlannedRoute; litres: Map<string, number> }[]> {
    const out = new Map<string, { route: PlannedRoute; litres: Map<string, number> }[]>();
    for (const route of this.result.routes)
      for (const stop of route.stops) {
        const litres = new Map(stop.quantities.map((q) => [q.fuelTypeId, q.litres]));
        out.set(stop.stationId, [...(out.get(stop.stationId) ?? []), { route, litres }]);
      }
    return out;
  }
}

const requested = (s: RoutingStation) => s.fuels.filter((f) => f.requestedL > 0);

/** QTY and BR-04 for one delivered quantity. */
function checkQuantity(
  stopId: string,
  station: RoutingStation | undefined,
  q: StopQuantityResult,
  report: Report,
) {
  const label = `${stopId} ${q.fuelTypeId}`;
  const req = station?.fuels.find((f) => f.fuelTypeId === q.fuelTypeId);
  if (!req || req.requestedL <= 0) return report('QTY', `${label} was not requested`);
  if (q.litres <= 0 || q.litres % STEP !== 0) report('QTY', `${label}: ${q.litres} L`);
  if (q.litres > req.requestedL) report('QTY', `${label} above its request`);
  if (q.litres > req.capacityL - req.levelL) report('BR-04', `${label} above free storage`);
}

/** QTY and BR-04: requested fuels only, in whole 100 L above 0, never above the request or the free space. */
function checkQuantities(v: View, report: Report) {
  for (const r of v.result.routes)
    for (const stop of r.stops) {
      const station = v.stations.get(stop.stationId);
      if (!station) report('QTY', `${stop.stationId} is not a station of the problem`);
      if (stop.quantities.length === 0) report('QTY', `${stop.stationId} has a stop without fuel`);
      for (const q of stop.quantities) checkQuantity(stop.stationId, station, q, report);
    }
}

function loadByFuel(r: PlannedRoute): Map<string, number> {
  const byFuel = new Map<string, number>();
  for (const q of r.stops.flatMap((s) => s.quantities))
    byFuel.set(q.fuelTypeId, (byFuel.get(q.fuelTypeId) ?? 0) + q.litres);
  return byFuel;
}

/** BR-31: the compartments are the tanker's, none above its size, no litres without a fuel. */
function checkCompartmentRows(tanker: RoutingTanker, r: PlannedRoute, report: Report) {
  const label = `${r.tankerId} trip ${r.tripNo}`;
  const sizes = new Map(tanker.compartments.map((c) => [c.position, c.sizeL]));
  const positions = new Set(r.compartments.map((c) => c.position));
  if (positions.size !== r.compartments.length || positions.size !== sizes.size)
    report('BR-31', `${label}: compartments do not match the tanker`);
  for (const c of r.compartments) {
    if (sizes.get(c.position) !== c.sizeL)
      report('BR-31', `${label} compartment ${c.position}: wrong size`);
    if (c.litres > c.sizeL)
      report('BR-31', `${label} compartment ${c.position}: ${c.litres} L in ${c.sizeL} L`);
    if (c.fuelTypeId === null && c.litres !== 0)
      report('BR-31', `${label} compartment ${c.position}: litres without a fuel`);
  }
}

/** BR-31: each fuel's compartments hold exactly its load, and no compartment holds a fuel not loaded. */
function checkCompartmentFuels(r: PlannedRoute, byFuel: Map<string, number>, report: Report) {
  const label = `${r.tankerId} trip ${r.tripNo}`;
  for (const [fuel, litres] of byFuel) {
    const held = sum(r.compartments.filter((c) => c.fuelTypeId === fuel).map((c) => c.litres));
    if (held !== litres)
      report('BR-31', `${label}: ${fuel} ${litres} L, compartments hold ${held} L`);
  }
  if (r.compartments.some((c) => c.fuelTypeId !== null && !byFuel.has(c.fuelTypeId)))
    report('BR-31', `${label}: a compartment holds a fuel not loaded`);
}

/** BR-06 and BR-31 for one route. */
function checkLoad(v: View, r: PlannedRoute, report: Report) {
  const tanker = v.tankers.get(r.tankerId);
  if (!tanker) return;
  const byFuel = loadByFuel(r);
  const total = sum([...byFuel.values()]);
  if (total !== r.litres)
    report('AC-16', `${r.tankerId} trip ${r.tripNo}: litres ${r.litres} ≠ ${total}`);
  if (total > sum(tanker.compartments.map((c) => c.sizeL)))
    report('BR-06', `${r.tankerId} trip ${r.tripNo} carries ${total} L`);
  checkCompartmentRows(tanker, r, report);
  checkCompartmentFuels(r, byFuel, report);
}

/** BR-25: the segments are home → stops → home, with the matrix's km and minutes, and the km are their sum. */
function checkSegments(v: View, r: PlannedRoute, points: readonly string[], report: Report) {
  const label = `${r.tankerId} trip ${r.tripNo}`;
  const chain = points.slice(1).map((to, i) => ({ from: points[i]!, to }));
  const same =
    r.segments.length === chain.length &&
    chain.every((c, i) => {
      const g = r.segments[i]!;
      return (
        g.from === c.from &&
        g.to === c.to &&
        g.kmHundredths === v.km(c.from, c.to) &&
        g.minutes === v.min(c.from, c.to)
      );
    });
  if (!same) report('BR-25', `${label}: segments are not home → stops → home`);
  if (r.kmHundredths !== sum(chain.map((c) => v.km(c.from, c.to))))
    report('BR-25', `${label}: km ≠ sum of its legs`);
}

/** Eq. 21: base + per 1,000 L, rounded up to the next minute. */
function unloadingTime({ params }: RoutingProblem, stop: PlannedStop): number {
  const litres = sum(stop.quantities.map((q) => q.litres));
  return Math.ceil((params.unloadingBaseMin * 1000 + params.unloadingMinPer1000L * litres) / 1000);
}

/** BR-07: the stop is reached inside the station's window. */
function checkWindow(
  station: RoutingStation,
  { stationId, arrivalMin }: PlannedStop,
  report: Report,
) {
  const { windowOpenMin: open, windowCloseMin: close } = station;
  if (arrivalMin < open || arrivalMin > close)
    report('BR-07', `${stationId} reached at ${arrivalMin}, window ${open}–${close}`);
}

/** FR-78 and BR-07 for one stop that driving reaches at `reached`; returns when the tanker leaves it. */
function checkStopTimes(
  v: View,
  stop: PlannedStop,
  order: number,
  reached: number,
  report: Report,
): number {
  const station = v.stations.get(stop.stationId);
  const arrival = Math.max(station?.windowOpenMin ?? 0, reached);
  const unload = unloadingTime(v.problem, stop);
  const follows =
    stop.arrivalMin === arrival &&
    stop.waitMin === arrival - reached &&
    stop.unloadMin === unload &&
    stop.order === order;
  if (!follows)
    report(
      'FR-78',
      `${stop.stationId}: arrival, wait, unloading or order does not follow Eq. 20 and 21`,
    );
  if (station) checkWindow(station, stop, report);
  return arrival + unload;
}

/** BR-25 and FR-78 for one route: Eq. 20 and 21 recomputed from its departure. */
function checkTimes(v: View, r: PlannedRoute, report: Report) {
  const label = `${r.tankerId} trip ${r.tripNo}`;
  const points = [r.warehouseId, ...r.stops.map((s) => s.stationId), r.warehouseId];
  if (points.some((p) => !v.has(p))) return report('BR-25', `${label}: a point without distances`);
  checkSegments(v, r, points, report);
  let clock = r.departureMin;
  r.stops.forEach((stop, i) => {
    clock = checkStopTimes(v, stop, i + 1, clock + v.min(points[i]!, stop.stationId), report);
  });
  // The clock has counted every minute since the departure: driving, waiting and unloading.
  const back = clock + v.min(points.at(-2)!, r.warehouseId);
  if (r.returnMin !== back || r.minutes !== back - r.departureMin)
    report('FR-78', `${label}: return ≠ departure + driving + unloading + waiting`);
}

/** The validator's own FR-35 pairing: per warehouse, tankers and drivers in ID order. */
function expectedPairs(p: RoutingProblem): { pairs: Map<string, string>; unpaired: string[] } {
  const pairs = new Map<string, string>();
  const unpaired: string[] = [];
  const tankers = [...p.tankers].sort((a, b) => text(a.tankerId, b.tankerId));
  const drivers = [...p.drivers].sort((a, b) => text(a.driverId, b.driverId));
  const homes = new Set(p.warehouses.map((w) => w.warehouseId));
  for (const w of [...homes].sort(text)) {
    const ds = drivers.filter((d) => d.homeWarehouseId === w);
    tankers
      .filter((t) => t.homeWarehouseId === w)
      .forEach((t, i) => {
        if (ds[i]) pairs.set(t.tankerId, ds[i].driverId);
        else unpaired.push(t.tankerId);
      });
  }
  unpaired.push(...tankers.filter((t) => !homes.has(t.homeWarehouseId)).map((t) => t.tankerId));
  return { pairs, unpaired: unpaired.toSorted(text) };
}

/** BR-18, BR-19, FR-35: home warehouse, available tanker, its paired driver. */
function checkPairs(v: View, report: Report) {
  const { pairs, unpaired } = expectedPairs(v.problem);
  for (const r of v.result.routes) {
    const tanker = v.tankers.get(r.tankerId);
    if (!tanker) report('FR-35', `${r.tankerId} is not an available tanker`);
    else if (tanker.homeWarehouseId !== r.warehouseId)
      report('BR-18', `${r.tankerId} route from ${r.warehouseId}, home ${tanker.homeWarehouseId}`);
    if (pairs.get(r.tankerId) !== r.driverId)
      report('FR-35', `${r.tankerId} driven by ${r.driverId}, not its pair`);
  }
  const got = [...v.result.unpairedTankers].sort(text);
  if (got.join() !== unpaired.join())
    report('FR-35', `unpaired tankers ${got.join()} ≠ ${unpaired.join()}`);
}

/** BR-23 for one tanker: at most one first and one second trip, and never a second without a first. */
const wrongTrips = (trips: readonly PlannedRoute[], first: number, second: number) =>
  trips.length > 2 || first > 1 || second > 1 || (second > 0 && first === 0);

function checkTankerTrips(tanker: string, trips: readonly PlannedRoute[], report: Report) {
  const first = trips.filter((t) => t.tripNo === 1);
  const second = trips.filter((t) => t.tripNo === 2);
  if (wrongTrips(trips, first.length, second.length))
    report('BR-23', `${tanker}: trips ${trips.map((t) => t.tripNo).join(', ')}`);
  const [one] = first;
  const [two] = second;
  if (one && one.departureMin < OPEN) report('BR-23', `${tanker} leaves before 05:00`);
  if (!one || !two) return;
  if (two.departureMin < one.returnMin + RELOAD)
    report('BR-23', `${tanker}: second trip leaves before the reload ends`);
  if (two.returnMin > CLOSE) report('BR-23', `${tanker}: second trip back after 22:00`);
}

/** BR-23: at most a first and a second trip; 05:00, reload and 22:00. */
function checkTrips(v: View, report: Report) {
  const byTanker = new Map<string, PlannedRoute[]>();
  for (const r of v.result.routes)
    byTanker.set(r.tankerId, [...(byTanker.get(r.tankerId) ?? []), r]);
  for (const [tanker, trips] of byTanker) checkTankerTrips(tanker, trips, report);
}

/** BR-24: one stop per station in the whole plan. */
function checkOneStop(v: View, report: Report) {
  for (const [station, stops] of v.deliveries())
    if (stops.length > 1) report('BR-24', `${station} has ${stops.length} stops`);
}

/** BR-08: per warehouse and fuel, the plan loads no more than the stock. */
function checkStock(v: View, report: Report) {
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

/** BR-17: no fuel more urgent than the deciding one is left at any warehouse. */
function checkMoreUrgent(v: View, stationId: string, urgent: FuelRequest[], report: Report) {
  for (const { fuelTypeId } of urgent)
    if (v.problem.warehouses.some((w) => v.remainingAtEnd(w.warehouseId, fuelTypeId) >= STEP))
      report('BR-17', `${stationId}: ${fuelTypeId} is more urgent and still in stock`);
}

/** BR-17: no warehouse closer than the one used still has the deciding fuel. */
function checkCloser(v: View, stationId: string, used: string, fuel: string, report: Report) {
  const order = v.closestFirst(stationId);
  const at = order.indexOf(used);
  for (const w of at < 0 ? order : order.slice(0, at))
    if (v.remainingAtEnd(w, fuel) >= STEP)
      report('BR-17', `${stationId}: ${w} is closer and has ${fuel}`);
}

/**
 * BR-17 (rule a): the deciding fuel is the most urgent requested fuel delivered; every more urgent fuel had no
 * stock anywhere, and every warehouse closer than the one used has less than 100 L of the deciding fuel.
 * Judged on the stock left at the end of the plan: the search gives stock back only when every decision that
 * needed the warehouse to be empty still holds.
 */
function checkClosest(v: View, report: Report) {
  for (const [stationId, stops] of v.deliveries()) {
    const station = v.stations.get(stationId);
    if (!station) continue;
    const { route, litres } = stops[0]!;
    const ordered = requested(station).toSorted(urgency);
    const deciding = ordered.findIndex((f) => (litres.get(f.fuelTypeId) ?? 0) > 0);
    if (deciding < 0) continue;
    checkMoreUrgent(v, stationId, ordered.slice(0, deciding), report);
    checkCloser(v, stationId, route.warehouseId, ordered[deciding]!.fuelTypeId, report);
  }
}

/** Can one tanker of the warehouse hold the whole request? (Compartments shared out every way.) */
function oneTankerHolds(v: View, warehouseId: string, request: readonly number[]): boolean {
  return v.problem.tankers
    .filter((t) => t.homeWarehouseId === warehouseId)
    .some((t) => {
      const sizes = t.compartments.map((c) => c.sizeL);
      const base = request.length + 1;
      for (let code = 0; code < base ** sizes.length; code++) {
        const space = request.map(() => 0);
        let c = code;
        for (const size of sizes) {
          const f = (c % base) - 1;
          if (f >= 0) space[f]! += size;
          c = Math.floor(c / base);
        }
        if (space.every((s, f) => s >= request[f]!)) return true;
      }
      return false;
    });
}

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
  if (
    !oneTankerHolds(
      v,
      route.warehouseId,
      fuels.map((x) => x.requestedL),
    )
  )
    return true;
  return (
    got === 0 &&
    v.result.unserved.some((u) => u.stationId === stationId && u.fuelTypeId === f.fuelTypeId)
  );
}

/** BR-05 / FR-30: full quantity keeping the safety stock, or a reduction the stock or the tanker size explains. */
function checkSafety(v: View, report: Report) {
  for (const [stationId, stops] of v.deliveries()) {
    const station = v.stations.get(stationId);
    if (!station) continue;
    const { route, litres } = stops[0]!;
    const fuels = requested(station);
    for (const f of fuels) {
      const got = litres.get(f.fuelTypeId) ?? 0;
      const label = `${stationId} ${f.fuelTypeId}`;
      if (got === f.requestedL && !keepsSafety(f, got))
        report('BR-05', `${label} falls below safety stock`);
      else if (got !== f.requestedL && !reductionExplained(v, stationId, route, fuels, f, got))
        report('BR-05', `${label}: ${got} of ${f.requestedL} L without a reason`);
    }
  }
}

function deliveredKeys(v: View): Set<string> {
  const delivered = new Set<string>();
  for (const [stationId, stops] of v.deliveries())
    for (const [fuel] of stops[0]!.litres) delivered.add(`${stationId}|${fuel}`);
  return delivered;
}

function listedCounts(v: View): Map<string, number> {
  const listed = new Map<string, number>();
  for (const u of v.result.unserved) {
    const key = `${u.stationId}|${u.fuelTypeId}`;
    listed.set(key, (listed.get(key) ?? 0) + 1);
  }
  return listed;
}

/** COMPLETE: each requested fuel is delivered or listed unserved, never both, never twice. */
function checkComplete(v: View, report: Report) {
  const delivered = deliveredKeys(v);
  const listed = listedCounts(v);
  for (const s of v.problem.stations)
    for (const f of requested(s)) {
      const key = `${s.stationId}|${f.fuelTypeId}`;
      const times = listed.get(key) ?? 0;
      if ((delivered.has(key) ? 1 : 0) + times !== 1)
        report('COMPLETE', `${key}: delivered ${delivered.has(key)}, listed ${times} times`);
    }
  for (const key of listed.keys()) {
    const [stationId, fuel] = key.split('|');
    const fuels = v.stations.get(stationId!)?.fuels ?? [];
    if (!fuels.some((f) => f.fuelTypeId === fuel && f.requestedL > 0))
      report('COMPLETE', `${key} listed but not requested`);
  }
}

/** TPL-FB-01: delivered from that warehouse, and every closer warehouse (the nearest included) has none left. */
function checkFallbacks(v: View, report: Report) {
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
function checkNoStock(v: View, report: Report) {
  for (const { stationId, fuelTypeId, reason } of v.result.unserved) {
    if (reason.code !== 'no_stock') continue;
    const named = reason.warehouseId;
    const said = named === null ? v.problem.warehouses.map((w) => w.warehouseId) : [named];
    for (const w of said)
      if (v.remainingAtEnd(w, fuelTypeId) >= STEP)
        report('FR-38', `${stationId} ${fuelTypeId}: no_stock, but ${w} still has it`);
  }
}

/** n ÷ d half-even (the validator's own rounding). */
function halfEven(n: bigint, d: bigint): bigint {
  const q = n / d;
  const twice = (n % d) * 2n;
  return twice > d || (twice === d && q % 2n === 1n) ? q + 1n : q;
}

/** AC-16: the plan totals are the sums of the routes. */
function checkSums(v: View, report: Report) {
  const { routes, totals } = v.result;
  const same =
    totals.kmHundredths === sum(routes.map((r) => r.kmHundredths)) &&
    totals.minutes === sum(routes.map((r) => r.minutes)) &&
    totals.litres === sum(routes.map((r) => r.litres));
  if (!same) report('AC-16', 'plan totals are not the sums of the routes');
}

/** Eq. 26 recomputed: thousandths of a dollar, half-even. */
function routeMilli(kmHundredths: number, consumption: number, price: number): number {
  const nano =
    BigInt(kmHundredths) *
    BigInt(Math.round(consumption * 1000)) *
    BigInt(Math.round(price * 10000));
  return Number(halfEven(nano, 1_000_000n));
}

/** Eq. 26 per route; true when a price or a consumption is missing (ERR-DATA-03). */
function checkRouteCosts(v: View, report: Report): boolean {
  const price = v.problem.params.fuelPriceUsdPerL;
  let missing = price === null;
  for (const r of v.result.routes) {
    const label = `${r.tankerId} trip ${r.tripNo}`;
    const consumption = v.tankers.get(r.tankerId)?.consumptionLPerKm ?? null;
    if (consumption === null || price === null) {
      missing = true;
      if (r.cost !== null) report('AC-16', `${label} has a cost without its inputs`);
      continue;
    }
    const milli = routeMilli(r.kmHundredths, consumption, price);
    const cents = Number(halfEven(BigInt(milli), 10n));
    if (r.cost?.milli !== milli || r.cost.cents !== cents)
      report('AC-16', `${label}: cost ≠ km × consumption × price`);
  }
  return missing;
}

/** Eq. 27: stored total = sum of stored route costs, shown total = sum of shown route costs; empty if one is. */
function checkPlanCost(v: View, report: Report) {
  const { routes, cost } = v.result;
  const costs = routes.map((r) => r.cost);
  if (costs.includes(null)) {
    if (cost !== null) report('AC-16', 'plan cost without every route cost');
    return;
  }
  const milli = sum(costs.map((c) => c!.milli));
  const cents = sum(costs.map((c) => c!.cents));
  if (cost?.milli !== milli || cost.cents !== cents)
    report('AC-16', 'plan cost is not the sum of the stored and shown route costs');
}

/** AC-16 and Eq. 26–27: totals are the sums; costs recomputed; ERR-DATA-03 when a value is missing. */
function checkTotals(v: View, report: Report) {
  checkSums(v, report);
  const missing = checkRouteCosts(v, report);
  if ((v.result.costFlag === 'ERR-DATA-03') !== missing)
    report('AC-16', `ERR-DATA-03 flag is ${String(v.result.costFlag)}`);
  checkPlanCost(v, report);
}

export class HardRulePlanValidator implements PlanValidator {
  check(problem: RoutingProblem, result: RoutingResult): Violation[] {
    const v = new View(problem, result);
    const violations: Violation[] = [];
    const report: Report = (rule, detail) => violations.push({ rule, detail });
    checkQuantities(v, report);
    for (const r of result.routes) {
      checkLoad(v, r, report);
      checkTimes(v, r, report);
    }
    checkPairs(v, report);
    checkTrips(v, report);
    checkOneStop(v, report);
    checkStock(v, report);
    checkClosest(v, report);
    checkSafety(v, report);
    checkComplete(v, report);
    checkFallbacks(v, report);
    checkNoStock(v, report);
    checkTotals(v, report);
    return violations;
  }
}
