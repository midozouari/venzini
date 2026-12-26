// ALG-04 step 9 (SDD 5.9.4): completes each trip once the stations are placed: final times (Eq. 20–22 and
// the departure shift of point d), segments and km with the return leg (BR-25), the compartment plan
// (BR-31) and the cost (ALG-05, Eq. 26 and 27).
import type { CostCalculator } from '../../cost/engine/cost-calculator';
import { compartmentPlan } from './compartments';
import { type Construction, loadOf, type StopLoad, type TankerTrips, tripOf } from './construction';
import { byText, type Network } from './network';
import type { Pair } from './preflight';
import type {
  FallbackFuel,
  PlannedRoute,
  PlannedSegment,
  RoutingResult,
  UnservedFuel,
} from './routing-types';
import type { Schedule } from './time-estimator';

function segmentsOf(net: Network, home: string, stops: readonly StopLoad[]): PlannedSegment[] {
  if (stops.length === 0) return []; // a trip an edit emptied (P7): it does not leave
  const points = [home, ...stops.map((s) => s.stationId), home];
  return points.slice(1).map((to, i) => ({
    from: points[i]!,
    to,
    kmHundredths: net.km(points[i]!, to),
    minutes: net.minutes(points[i]!, to),
  }));
}

/** One trip with its times, legs, compartments and cost. */
export function routeOf(
  net: Network,
  cost: CostCalculator,
  { tanker, driverId }: Pair,
  tripNo: 1 | 2,
  stops: readonly StopLoad[],
  schedule: Schedule,
): PlannedRoute {
  const segments = segmentsOf(net, tanker.homeWarehouseId, stops);
  const kmHundredths = segments.reduce((s, g) => s + g.kmHundredths, 0);
  const litres = stops.reduce((s, x) => s + x.litres, 0);
  return {
    tankerId: tanker.tankerId,
    tripNo,
    driverId,
    warehouseId: tanker.homeWarehouseId,
    departureMin: schedule.departureMin,
    returnMin: schedule.returnMin,
    kmHundredths,
    minutes: schedule.returnMin - schedule.departureMin,
    litres,
    segments,
    compartments: compartmentPlan(tanker, loadOf(stops)),
    stops: stops.map((s, i) => ({
      stationId: s.stationId,
      order: i + 1,
      arrivalMin: schedule.arrivals[i]!,
      waitMin: schedule.waits[i]!,
      unloadMin: schedule.unloads[i]!,
      quantities: s.quantities,
    })),
    cost: cost.routeCost(
      kmHundredths,
      tanker.consumptionLPerKm,
      net.problem.params.fuelPriceUsdPerL,
    ),
  };
}

/** The routes of one tanker: first trip from 05:00, second from the first's return plus the reload time. */
function routesOf(
  net: Network,
  cost: CostCalculator,
  c: Construction,
  t: TankerTrips,
): PlannedRoute[] {
  const home = t.pair.tanker.homeWarehouseId;
  const routes: PlannedRoute[] = [];
  const schedules = c.schedules(t.pair.tanker, t.trips);
  for (const tripNo of [1, 2] as const) {
    const stops = tripOf(t, tripNo);
    if (stops.length === 0) continue;
    const earliest = schedules[tripNo - 1]!;
    routes.push(routeOf(net, cost, t.pair, tripNo, stops, c.times.shifted(home, stops, earliest)));
  }
  return routes;
}

/** The routes with their sums (AC-16, Eq. 27). */
export function summedUp(
  net: Network,
  cost: CostCalculator,
  routes: readonly PlannedRoute[],
): Pick<RoutingResult, 'routes' | 'totals' | 'cost' | 'costFlag'> {
  const missingCost =
    net.problem.params.fuelPriceUsdPerL === null ||
    routes.some(
      (r) => net.tankers.find((t) => t.tankerId === r.tankerId)!.consumptionLPerKm === null,
    );
  return {
    routes,
    totals: {
      kmHundredths: routes.reduce((s, r) => s + r.kmHundredths, 0),
      minutes: routes.reduce((s, r) => s + r.minutes, 0),
      litres: routes.reduce((s, r) => s + r.litres, 0),
    },
    cost: cost.planCost(routes.map((r) => r.cost)),
    costFlag: missingCost ? 'ERR-DATA-03' : null,
  };
}

const byStationFuel = (a: UnservedFuel | FallbackFuel, b: UnservedFuel | FallbackFuel) =>
  byText(a.stationId, b.stationId) || byText(a.fuelTypeId, b.fuelTypeId);

export function planResult(
  net: Network,
  cost: CostCalculator,
  c: Construction,
  lists: { unserved: UnservedFuel[]; fallbacks: FallbackFuel[]; unpaired: readonly string[] },
  timeLimited: boolean,
): RoutingResult {
  // c.tankers is in tanker ID order and each tanker gives trip 1 before trip 2.
  const routes = c.tankers.flatMap((t) => routesOf(net, cost, c, t));
  return {
    ...summedUp(net, cost, routes),
    unserved: [...lists.unserved].sort(byStationFuel),
    fallbacks: [...lists.fallbacks].sort(byStationFuel),
    unpairedTankers: lists.unpaired,
    stats: { evaluations: c.evaluations, timeLimited },
  };
}
