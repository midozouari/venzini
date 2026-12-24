// The objective of ALG-04 (SDD 5.9.4, Equation 23, FR-41). Two plans are compared key by key, lower is better:
// 1. projected stockouts: stops reached strictly after their stockout time, plus stations with a high-risk
//    fuel that gets 0 L. A station counts at most once;
// 2. priority left unserved: the sum of (n + 1 − rank) over the stations with no stop, n = ranked stations;
// 3. the exact total cost, before any rounding; the total km when the price or a consumption is missing
//    (ERR-DATA-03).
// Cost never outweighs key 1 or 2. Arrivals are those of the earliest departure: the final departure shift
// (TimeEstimator.shifted) keeps every stockout status.
import { nanoPerHundredthKm } from '../../cost/engine/cost-calculator';
import type { Schedules, StopLoad, TankerTrips, Trips } from './construction';
import type { Network, Tanker } from './network';
import type { RoutingStation } from './routing-types';

export interface Objective {
  stockouts: number;
  priorityLeft: number;
  /** Whole 10⁻⁹ dollars, or hundredths of a km when a cost is missing. */
  cost: number;
}

export const ZERO: Objective = { stockouts: 0, priorityLeft: 0, cost: 0 };

/** Equation 23: negative when `a` is better, 0 when equal. */
export const compareObjective = (a: Objective, b: Objective): number =>
  a.stockouts - b.stockouts || a.priorityLeft - b.priorityLeft || a.cost - b.cost;

export const addObjective = (a: Objective, b: Objective): Objective => ({
  stockouts: a.stockouts + b.stockouts,
  priorityLeft: a.priorityLeft + b.priorityLeft,
  cost: a.cost + b.cost,
});

export class PlanObjective {
  /** Cost of a hundredth of a km per tanker; null when every plan is compared on km. */
  private readonly rates: ReadonlyMap<string, number> | null;

  /** `tankers` are the paired ones: only they can carry a trip, so only their consumption matters. */
  constructor(
    private readonly net: Network,
    tankers: readonly Tanker[],
  ) {
    const price = net.problem.params.fuelPriceUsdPerL;
    const rates = new Map<string, number>();
    for (const t of tankers)
      if (price !== null && t.consumptionLPerKm !== null)
        rates.set(t.tankerId, Number(nanoPerHundredthKm(t.consumptionLPerKm, price)));
    this.rates = rates.size === tankers.length ? rates : null;
  }

  /** Has a high-risk requested fuel that gets 0 L (`stop` null: the station has no stop). */
  private misses(station: RoutingStation, stop: StopLoad | null): boolean {
    return station.fuels.some(
      (f) =>
        f.requestedL > 0 &&
        f.riskLevel === 'high' &&
        !stop?.quantities.some((q) => q.fuelTypeId === f.fuelTypeId && q.litres > 0),
    );
  }

  private isStockout(stop: StopLoad, arrivalMin: number): boolean {
    const station = this.net.station(stop.stationId);
    const late = station.stockoutMin !== null && arrivalMin > station.stockoutMin;
    return late || this.misses(station, stop);
  }

  private km(home: string, stops: readonly StopLoad[]): number {
    if (stops.length === 0) return 0;
    let at = home;
    let km = 0;
    for (const s of stops) {
      km += this.net.km(at, s.stationId);
      at = s.stationId;
    }
    return km + this.net.km(at, home);
  }

  /** The part of the objective one tanker's trips make: its stops and its km. */
  ofTrips(tanker: Tanker, trips: Trips, schedules: Schedules): Objective {
    let stockouts = 0;
    trips.forEach((stops, trip) =>
      stops.forEach((s, i) => {
        if (this.isStockout(s, schedules[trip]!.arrivals[i]!)) stockouts++;
      }),
    );
    const home = tanker.homeWarehouseId;
    const km = this.km(home, trips[0]) + this.km(home, trips[1]);
    return { stockouts, priorityLeft: 0, cost: km * (this.rates?.get(tanker.tankerId) ?? 1) };
  }

  /** The part of a station with no stop. A station that asks for nothing is not left unserved. */
  ofUnserved(station: RoutingStation): Objective {
    if (!station.fuels.some((f) => f.requestedL > 0)) return ZERO;
    return {
      stockouts: this.misses(station, null) ? 1 : 0,
      priorityLeft: this.net.stations.length + 1 - station.rank,
      cost: 0,
    };
  }

  /** Equation 23 of a whole plan. */
  ofPlan(
    tankers: readonly TankerTrips[],
    schedulesOf: (tanker: Tanker, trips: Trips) => Schedules,
  ): Objective {
    const served = new Set(tankers.flatMap((t) => t.trips.flat().map((s) => s.stationId)));
    const parts = [
      ...tankers.map((t) =>
        this.ofTrips(t.pair.tanker, t.trips, schedulesOf(t.pair.tanker, t.trips)),
      ),
      ...this.net.stations.filter((s) => !served.has(s.stationId)).map((s) => this.ofUnserved(s)),
    ];
    return parts.reduce((a, b) => addObjective(a, b), ZERO);
  }
}
