// TC-AI-05: the two baselines (SRS 3; docs/ai-evaluation.md). No forecast: a station with a tank under its
// safety stock is refilled to capacity by the nearest free tanker, the most urgent station first. A: one
// station per trip. B: a tanker with space left goes on to the nearest other due station.
// The hard rules are the production's own code: pairs, compartments, times, stock and costs.
import { Alg05CostCalculator } from '../../src/cost/engine/cost-calculator';
import { StockLedger } from '../../src/routing/engine/allocation';
import { roomBeside } from '../../src/routing/engine/compartments';
import { loadOf, type StopLoad } from '../../src/routing/engine/construction';
import {
  byText,
  DEPOT_OPEN_MIN,
  floorStep,
  LITRE_STEP,
  Network,
  RELOAD_MIN,
} from '../../src/routing/engine/network';
import { routeOf, summedUp } from '../../src/routing/engine/plan-result';
import { type Pair, pairTankers } from '../../src/routing/engine/preflight';
import type {
  FuelRequest,
  PlannedRoute,
  RoutingProblem,
  RoutingResult,
  RoutingStation,
  StopQuantityResult,
} from '../../src/routing/engine/routing-types';
import { type Schedule, TimeEstimator } from '../../src/routing/engine/time-estimator';

export type BaselineKind = 'A' | 'B';

/** What a baseline knows of a station in the evening. */
export interface EveningStation {
  stationId: string;
  windowOpenMin: number;
  windowCloseMin: number;
  tanks: readonly { fuelTypeId: string; levelL: number; capacityL: number; safetyStockL: number }[];
}

type Resources = Omit<RoutingProblem, 'stations'>;

const cost = new Alg05CostCalculator();
const against = (t: { levelL: number; safetyStockL: number }) => t.levelL / t.safetyStockL;
const lowest = (s: EveningStation) => Math.min(...s.tanks.map(against));

/** The due stations, the most urgent first, asking for all their free space, the most urgent fuel first. */
export function dueStations(stations: readonly EveningStation[]): RoutingStation[] {
  return stations
    .filter((s) => s.tanks.some((t) => t.levelL < t.safetyStockL))
    .sort((a, b) => lowest(a) - lowest(b) || byText(a.stationId, b.stationId))
    .map(({ stationId, windowOpenMin, windowCloseMin, tanks }, i) => ({
      stationId,
      rank: i + 1,
      riskLevel: 'low',
      hoursToStockout: null,
      stockoutMin: null,
      windowOpenMin,
      windowCloseMin,
      fuels: [...tanks]
        .sort((a, b) => against(a) - against(b) || byText(a.fuelTypeId, b.fuelTypeId))
        .map((t): FuelRequest => ({
          ...t,
          requestedL: floorStep(t.capacityL - t.levelL),
          hoursToStockout: null,
          riskLevel: 'low',
          forecastL: [],
        }))
        .filter((f) => f.requestedL > 0),
    }));
}

interface Trip {
  pair: Pair;
  tripNo: 1 | 2;
  stops: readonly StopLoad[];
  schedule: Schedule;
}

/** One evening's plan of a baseline. */
class BaselineDay {
  private readonly net: Network;
  private readonly ledger: StockLedger;
  private readonly times: TimeEstimator;
  private readonly trips: Trip[] = [];
  private readonly served = new Set<string>();

  constructor(
    readonly problem: RoutingProblem,
    private readonly kind: BaselineKind,
  ) {
    this.net = new Network(problem);
    this.ledger = new StockLedger(this.net);
    this.times = new TimeEstimator(this.net, problem.params);
  }

  plan(): RoutingResult {
    const pairing = pairTankers(this.net);
    for (const station of this.net.stations) {
      if (this.served.has(station.stationId)) continue;
      const first = this.nearestFree(station, pairing.pairs);
      if (!first) continue; // no tanker or no fuel today: due again tomorrow
      this.trips.push(this.kind === 'A' ? this.take(first) : this.goOn(this.take(first)));
    }
    const routes = this.trips
      .map((t): PlannedRoute => routeOf(this.net, cost, t.pair, t.tripNo, t.stops, t.schedule))
      .sort((a, b) => byText(a.tankerId, b.tankerId) || a.tripNo - b.tripNo);
    return {
      ...summedUp(this.net, cost, routes),
      unserved: [],
      fallbacks: [],
      unpairedTankers: pairing.unpaired,
      stats: { evaluations: 0, timeLimited: false },
    };
  }

  /** The closest warehouse with a free tanker for the station; there, the one that carries most, then arrives first. */
  private nearestFree(
    station: RoutingStation,
    pairs: ReadonlyMap<string, readonly Pair[]>,
  ): Trip | null {
    for (const warehouse of this.net.warehousesByDistance(station.stationId)) {
      const [best] = (pairs.get(warehouse) ?? [])
        .flatMap((pair) => this.nextTrip(pair, station) ?? [])
        .sort(
          (a, b) =>
            b.stops[0]!.litres - a.stops[0]!.litres ||
            a.schedule.arrivals[0]! - b.schedule.arrivals[0]! ||
            byText(a.pair.tanker.tankerId, b.pair.tanker.tankerId),
        );
      if (best) return best;
    }
    return null;
  }

  /** The tanker's next trip with this station alone, or null when it has none left that is possible. */
  private nextTrip(pair: Pair, station: RoutingStation): Trip | null {
    const done = this.trips.filter((t) => t.pair.tanker.tankerId === pair.tanker.tankerId);
    if (done.length === 2) return null;
    const departure = done[0] ? done[0].schedule.returnMin + RELOAD_MIN : DEPOT_OPEN_MIN;
    return this.withStop({ pair, tripNo: done[0] ? 2 : 1, stops: [] }, station, departure);
  }

  /** The trip with one more stop, or null when its most urgent fuel or the times do not allow it. */
  private withStop(
    trip: Omit<Trip, 'schedule'>,
    station: RoutingStation,
    departureMin: number,
  ): Trip | null {
    const quantities = this.quantities(trip, station);
    if (quantities[0]?.fuelTypeId !== station.fuels[0]!.fuelTypeId) return null;
    const litres = quantities.reduce((s, q) => s + q.litres, 0);
    const stops = [...trip.stops, { stationId: station.stationId, litres, quantities }];
    const schedule = this.times.forward(trip.pair.tanker.homeWarehouseId, stops, departureMin);
    return this.times.failure(schedule, stops, trip.tripNo) ? null : { ...trip, stops, schedule };
  }

  /** What still fits beside the load of the trip: the most urgent fuel first, whole 100 L, one fuel per compartment. */
  private quantities({ pair, stops }: Omit<Trip, 'schedule'>, station: RoutingStation) {
    const { sizes, homeWarehouseId } = pair.tanker;
    const given: StopQuantityResult[] = [];
    for (const { fuelTypeId, requestedL } of station.fuels) {
      const load = loadOf([...stops, { quantities: given }]);
      const others = load.filter(([f]) => f !== fuelTypeId);
      const loaded = load.find(([f]) => f === fuelTypeId)?.[1] ?? 0;
      const room = roomBeside(sizes, others) - loaded;
      const stock = this.ledger.remaining(homeWarehouseId, fuelTypeId);
      const litres = floorStep(Math.min(requestedL, room, stock));
      if (litres >= LITRE_STEP) given.push({ fuelTypeId, requestedL, litres });
    }
    return given;
  }

  /** The last stop of the trip is decided: its fuel leaves the warehouse. */
  private take(trip: Trip): Trip {
    const stop = trip.stops.at(-1)!;
    this.ledger.take(trip.pair.tanker.homeWarehouseId, stop.quantities);
    this.served.add(stop.stationId);
    return trip;
  }

  /** B: on to the nearest other due station that the space left brings back to its safety stock, again and again. */
  private goOn(trip: Trip): Trip {
    const at = trip.stops.at(-1)!.stationId;
    const nearest = this.net.stations
      .filter((s) => !this.served.has(s.stationId))
      .sort(
        (a, b) =>
          this.net.km(at, a.stationId) - this.net.km(at, b.stationId) ||
          byText(a.stationId, b.stationId),
      );
    for (const station of nearest) {
      const longer = this.withStop(trip, station, trip.schedule.departureMin);
      if (longer && backToSafety(station.fuels[0]!, longer.stops.at(-1)!))
        return this.goOn(this.take(longer));
    }
    return trip;
  }
}

const backToSafety = (urgent: FuelRequest, stop: StopLoad) =>
  urgent.levelL + stop.quantities[0]!.litres >= urgent.safetyStockL;

/** The plan of the next day and the problem it answers, for the PlanValidator. */
export function baselinePlan(
  kind: BaselineKind,
  stations: readonly EveningStation[],
  resources: Resources,
): { problem: RoutingProblem; result: RoutingResult } {
  const problem = { ...resources, stations: dueStations(stations) };
  return { problem, result: new BaselineDay(problem, kind).plan() };
}
