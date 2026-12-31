// The objective of ALG-04 (SDD 5.9.4, Equation 23, FR-41). Two plans are compared key by key, lower is better:
// 0. fuels with litres fixed by the manager that are not delivered (P7); always 0 without fixed litres;
// 1. projected stockouts: stops reached strictly after their stockout time, plus stations with a high-risk
//    fuel that gets 0 L. A station counts at most once;
// 2. priority left unserved: the sum of (n + 1 − rank) over the stations with no stop, n = ranked stations;
// 3. the exact total cost, before any rounding; the total km when the price or a consumption is missing
//    (ERR-DATA-03).
// Cost never outweighs the keys before it. Arrivals are those of the earliest departure: the final departure shift
// (TimeEstimator.shifted) keeps every stockout status.
import { nanoPerHundredthKm } from '../../cost/engine/cost-calculator';
import type { Schedules, StopLoad, Trips } from './construction';
import { fixedFuels, type Network, type Tanker } from './network';
import type { RoutingStation } from './routing-types';

export interface Objective {
  fixedLeft: number;
  stockouts: number;
  priorityLeft: number;
  /** Whole 10⁻⁹ dollars, or hundredths of a km when a cost is missing. */
  cost: number;
}

export const ZERO: Objective = { fixedLeft: 0, stockouts: 0, priorityLeft: 0, cost: 0 };

/** Equation 23: negative when `a` is better, 0 when equal. */
export const compareObjective = (a: Objective, b: Objective): number =>
  a.fixedLeft - b.fixedLeft ||
  a.stockouts - b.stockouts ||
  a.priorityLeft - b.priorityLeft ||
  a.cost - b.cost;

export const addObjective = (a: Objective, b: Objective): Objective => ({
  fixedLeft: a.fixedLeft + b.fixedLeft,
  stockouts: a.stockouts + b.stockouts,
  priorityLeft: a.priorityLeft + b.priorityLeft,
  cost: a.cost + b.cost,
});

export class PlanObjective {
  /** Cost of a hundredth of a km per tanker; null when every plan is compared on km. */
  private readonly rates: ReadonlyMap<string, number> | null;

  /** n of Eq. 23: the ranked stations. More than those of the problem once the manager rejected one (P7). */
  private readonly lastRank: number;

  /** `tankers` are the paired ones: only they can carry a trip, so only their consumption matters. */
  constructor(
    private readonly net: Network,
    tankers: readonly Tanker[],
  ) {
    this.lastRank = Math.max(net.stations.length, ...net.stations.map((s) => s.rank));
    const price = net.problem.params.fuelPriceUsdPerL;
    const rates = new Map<string, number>();
    for (const t of tankers)
      if (price !== null && t.consumptionLPerKm !== null)
        rates.set(t.tankerId, Number(nanoPerHundredthKm(t.consumptionLPerKm, price)));
    this.rates = rates.size === tankers.length ? rates : null;
  }

  /** Has a high-risk requested fuel that gets 0 L (`stop` null: the station has no stop). */
  private misses(station: RoutingStation, stop: StopLoad | null): boolean {
    return this.net
      .wantedFuels(station.stationId)
      .some(
        (f) =>
          f.riskLevel === 'high' &&
          !stop?.quantities.some((q) => q.fuelTypeId === f.fuelTypeId && q.litres > 0),
      );
  }

  /** The fixed fuels a station does not get (`stop` null: it has no stop). */
  private fixedLeft(station: RoutingStation, stop: StopLoad | null): number {
    return fixedFuels(station).filter(
      (f) => !stop?.quantities.some((q) => q.fuelTypeId === f.fuelTypeId && q.litres > 0),
    ).length;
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
    let fixedLeft = 0;
    trips.forEach((stops, trip) =>
      stops.forEach((s, i) => {
        if (this.isStockout(s, schedules[trip]!.arrivals[i]!)) stockouts++;
        fixedLeft += this.fixedLeft(this.net.station(s.stationId), s);
      }),
    );
    const home = tanker.homeWarehouseId;
    const km = this.km(home, trips[0]) + this.km(home, trips[1]);
    const cost = km * (this.rates?.get(tanker.tankerId) ?? 1);
    return { fixedLeft, stockouts, priorityLeft: 0, cost };
  }

  /** The part of a station with no stop. A station that asks for nothing is not left unserved. */
  ofUnserved(station: RoutingStation): Objective {
    if (this.net.wantedFuels(station.stationId).length === 0) return ZERO;
    return {
      fixedLeft: this.fixedLeft(station, null),
      stockouts: this.misses(station, null) ? 1 : 0,
      priorityLeft: this.lastRank + 1 - station.rank,
      cost: 0,
    };
  }
}
