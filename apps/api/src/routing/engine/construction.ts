// ALG-04 construction (SDD 5.9.4): cheapest insertion in priority order (Eq. 24), first trips before second
// trips (Eq. 22). Every tanker-driver pair starts with an empty first trip. A station goes where it adds the
// fewest kilometres among the positions that respect every rule; ties go to the lower tanker ID (route
// order), then the lower position. A second trip opens only for a station that fits on no first trip, and
// only for a tanker whose first trip is not empty. A change to a first trip rechecks the tanker's second
// trip, which leaves after the first returns (point "trip 2 depends on trip 1").
import { CompartmentCheck, type Load } from './compartments';
import { byText, DEPOT_OPEN_MIN, type Network, RELOAD_MIN } from './network';
import type { Pair, Pairing } from './preflight';
import type { FeasibilityCheck } from './route-planner';
import type { StopQuantityResult, UnservedReason } from './routing-types';
import { TimeEstimator, type TimeFailure, type TripStop } from './time-estimator';

export interface StopLoad extends TripStop {
  quantities: readonly StopQuantityResult[];
}

export interface TankerTrips {
  pair: Pair;
  /** [first trip, second trip]; a second trip is never kept without a first. */
  trips: [StopLoad[], StopLoad[]];
}

/** How far a candidate got before failing: the furthest check passed names the reason (FR-38). */
const STAGES = ['capacity', 'compartments', 'window', 'depot_close'] as const;
type Stage = (typeof STAGES)[number];

type Candidate = { ok: true; deltaKm: number } | { ok: false; stage: Stage };

interface Best {
  tanker: TankerTrips;
  tripNo: 1 | 2;
  position: number;
  deltaKm: number;
}

/** The load of a trip per fuel, in fuel ID order (Load). */
export function loadOf(stops: readonly StopLoad[]): Load {
  const byFuel = new Map<string, number>();
  for (const s of stops)
    for (const q of s.quantities)
      byFuel.set(q.fuelTypeId, (byFuel.get(q.fuelTypeId) ?? 0) + q.litres);
  return [...byFuel.entries()].sort((a, b) => byText(a[0], b[0]));
}

const totalOf = (load: Load) => load.reduce((s, [, l]) => s + l, 0);

/** The stops of one trip of a tanker. */
export const tripOf = (t: TankerTrips, tripNo: 1 | 2): StopLoad[] =>
  tripNo === 1 ? t.trips[0] : t.trips[1];

export class Construction {
  readonly tankers: TankerTrips[];
  evaluations = 0;
  private readonly compartments = new CompartmentCheck();
  readonly times: TimeEstimator;

  constructor(
    private readonly net: Network,
    pairing: Pairing,
    private readonly checks: ReadonlySet<FeasibilityCheck>,
  ) {
    this.tankers = [...pairing.pairs.values()]
      .flat()
      .sort((a, b) => byText(a.tanker.tankerId, b.tanker.tankerId))
      .map((pair) => ({ pair, trips: [[], []] }));
    this.times = new TimeEstimator(net, net.problem.params, {
      window: checks.has('window'),
      depotClose: checks.has('depot_close'),
    });
  }

  /** Earliest departure of a trip (Eq. 22): 05:00, or the first trip's return plus the reload time. */
  earliestDeparture(t: TankerTrips, tripNo: 1 | 2, first: readonly StopLoad[]): number {
    if (tripNo === 1) return DEPOT_OPEN_MIN;
    const home = t.pair.tanker.homeWarehouseId;
    const ret = this.times.forward(home, first, DEPOT_OPEN_MIN).returnMin;
    return ret + (this.checks.has('reload') ? RELOAD_MIN : 0);
  }

  /** The time rules of one trip (BR-07, BR-23). */
  private timeFailure(t: TankerTrips, tripNo: 1 | 2, stops: StopLoad[], first: StopLoad[]) {
    const home = t.pair.tanker.homeWarehouseId;
    const schedule = this.times.forward(home, stops, this.earliestDeparture(t, tripNo, first));
    return this.times.failure(schedule, stops, tripNo);
  }

  /** Capacity, compartments, then times; a new first trip also rechecks the second trip. */
  private check(t: TankerTrips, tripNo: 1 | 2, stops: StopLoad[]): Stage | null {
    const load = loadOf(stops);
    if (this.checks.has('capacity') && totalOf(load) > t.pair.tanker.capacityL) return 'capacity';
    if (this.checks.has('compartments') && !this.compartments.fits(t.pair.tanker, load))
      return 'compartments';
    const first = tripNo === 1 ? stops : t.trips[0];
    const failure: TimeFailure | null =
      this.timeFailure(t, tripNo, stops, first) ??
      (tripNo === 1 && t.trips[1].length > 0 && this.checks.has('trip2_recheck')
        ? this.timeFailure(t, 2, t.trips[1], stops)
        : null);
    return failure;
  }

  /** Eq. 24: inserting k between i and j adds d(i,k) + d(k,j) − d(i,j). */
  private delta(home: string, stops: readonly StopLoad[], position: number, stationId: string) {
    const i = position === 0 ? home : stops[position - 1]!.stationId;
    const j = position === stops.length ? home : stops[position]!.stationId;
    return this.net.km(i, stationId) + this.net.km(stationId, j) - this.net.km(i, j);
  }

  private candidate(t: TankerTrips, tripNo: 1 | 2, position: number, stop: StopLoad): Candidate {
    this.evaluations++;
    const current = tripOf(t, tripNo);
    const stops = [...current.slice(0, position), stop, ...current.slice(position)];
    const stage = this.check(t, tripNo, stops);
    if (stage) return { ok: false, stage };
    return {
      ok: true,
      deltaKm: this.delta(t.pair.tanker.homeWarehouseId, current, position, stop.stationId),
    };
  }

  /** The tankers that may serve this warehouse's stations (BR-18, BR-19), in ID order. */
  private tankersOf(warehouseId: string): TankerTrips[] {
    if (!this.checks.has('home_warehouse')) return this.tankers;
    return this.tankers.filter((t) => t.pair.tanker.homeWarehouseId === warehouseId);
  }

  /** The cheapest feasible position over the trips of one kind; the furthest failure otherwise. */
  private search(tankers: TankerTrips[], tripNo: 1 | 2, stop: StopLoad) {
    let best: Best | null = null;
    let furthest = -1;
    for (const t of tankers) {
      if (tripNo === 2 && t.trips[0].length === 0) continue;
      for (let position = 0; position <= tripOf(t, tripNo).length; position++) {
        const c = this.candidate(t, tripNo, position, stop);
        if (!c.ok) furthest = Math.max(furthest, STAGES.indexOf(c.stage));
        else if (!best || c.deltaKm < best.deltaKm)
          best = { tanker: t, tripNo, position, deltaKm: c.deltaKm };
      }
    }
    return { best, furthest };
  }

  /**
   * Places one station with its quantities: first trips, then second trips. Returns the reason when it fits
   * nowhere: the furthest check any candidate passed (capacity, compartments, window, depot close).
   */
  insert(
    warehouseId: string,
    stop: StopLoad,
  ): { ok: true } | { ok: false; reason: UnservedReason } {
    const tankers = this.tankersOf(warehouseId);
    const first = this.search(tankers, 1, stop);
    const second = first.best ? null : this.search(tankers, 2, stop);
    const found = first.best ?? second?.best;
    if (found) {
      tripOf(found.tanker, found.tripNo).splice(found.position, 0, stop);
      return { ok: true };
    }
    const stage = STAGES[Math.max(first.furthest, second?.furthest ?? -1)] ?? 'capacity';
    return { ok: false, reason: this.reason(stage, warehouseId, tankers, stop) };
  }

  private reason(
    stage: Stage,
    warehouseId: string,
    tankers: TankerTrips[],
    stop: StopLoad,
  ): UnservedReason {
    if (stage !== 'capacity') return { code: stage, warehouseId };
    const free = tankers.flatMap((t) =>
      t.trips
        .filter((_, i) => i === 0 || t.trips[0].length > 0)
        .map((trip) => t.pair.tanker.capacityL - totalOf(loadOf(trip))),
    );
    return { code: 'capacity', warehouseId, needL: stop.litres, maxFreeL: Math.max(0, ...free) };
  }
}
