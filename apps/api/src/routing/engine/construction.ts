// ALG-04 construction (SDD 5.9.4): cheapest insertion in priority order (Eq. 24), first trips before second
// trips (Eq. 22). Every tanker-driver pair starts with an empty first trip. A station goes where it adds the
// fewest kilometres among the positions that respect every rule; ties go to the lower tanker ID (route
// order), then the lower position. A second trip opens only for a station that fits on no first trip, and
// only for a tanker whose first trip is not empty. A change to a first trip rechecks the tanker's second
// trip, which leaves after the first returns (point "trip 2 depends on trip 1").
import { CompartmentCheck, type Load } from './compartments';
import { byText, DEPOT_OPEN_MIN, type Network, RELOAD_MIN, type Tanker } from './network';
import type { Pair, Pairing } from './preflight';
import type { FeasibilityCheck } from './route-planner';
import type { StopQuantityResult, UnservedReason } from './routing-types';
import { type Schedule, TimeEstimator, type TripStop } from './time-estimator';

export interface StopLoad extends TripStop {
  quantities: readonly StopQuantityResult[];
}

/** [first trip, second trip]; a second trip is never kept without a first. Never changed in place. */
export type Trips = readonly [readonly StopLoad[], readonly StopLoad[]];
/** Both trips from their earliest departures. */
export type Schedules = readonly [Schedule, Schedule];

export interface TankerTrips {
  readonly pair: Pair;
  trips: Trips;
}

/** How far a candidate got before failing: the furthest check passed names the reason (FR-38). */
const STAGES = ['capacity', 'compartments', 'window', 'depot_close'] as const;
type Stage = (typeof STAGES)[number];

type Candidate = { ok: true; deltaKm: number } | { ok: false; stage: Stage | 'refused' };

/**
 * The retries of the local search accept a feasible position only when it improves Equation 23; the
 * construction has no such rule (Eq. 24 alone).
 */
export type Accept = (t: TankerTrips, trips: Trips, schedules: Schedules) => boolean;

export type Insertion = { ok: true; tanker: TankerTrips } | { ok: false; reason: UnservedReason };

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
  // A fuel the manager set to 0 keeps its row at the stop and loads nothing.
  return [...byFuel.entries()].filter(([, l]) => l > 0).sort((a, b) => byText(a[0], b[0]));
}

const totalOf = (load: Load) => load.reduce((s, [, l]) => s + l, 0);

/** The stops of one trip of a tanker. */
export const tripOf = (t: TankerTrips, tripNo: 1 | 2): readonly StopLoad[] =>
  tripNo === 1 ? t.trips[0] : t.trips[1];

/** A trip with one more stop. */
export const inserted = (stops: readonly StopLoad[], position: number, stop: StopLoad) => [
  ...stops.slice(0, position),
  stop,
  ...stops.slice(position),
];

/** The tanker's trips with one of them replaced. */
export const withTrip = (t: TankerTrips, tripNo: 1 | 2, stops: readonly StopLoad[]): Trips =>
  tripNo === 1 ? [stops, t.trips[1]] : [t.trips[0], stops];

export class Construction {
  readonly tankers: TankerTrips[];
  /** Candidates checked: insertion positions here, and the moves of the local search. */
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

  /** Both trips from their earliest departure: 05:00, then the first return plus the reload (Eq. 20–22). */
  schedules(tanker: Tanker, trips: Trips): Schedules {
    const home = tanker.homeWarehouseId;
    const first = this.times.forward(home, trips[0], DEPOT_OPEN_MIN);
    const reload = this.checks.has('reload') ? RELOAD_MIN : 0;
    return [first, this.times.forward(home, trips[1], first.returnMin + reload)];
  }

  private loadFailure(tanker: Tanker, stops: readonly StopLoad[]): Stage | null {
    const load = loadOf(stops);
    if (this.checks.has('capacity') && totalOf(load) > tanker.capacityL) return 'capacity';
    if (this.checks.has('compartments') && !this.compartments.fits(tanker, load))
      return 'compartments';
    return null;
  }

  /**
   * Every rule of a trip on new trips of a tanker: capacity, compartments, then times, for the `changed`
   * trips. A changed first trip also rechecks the second, which leaves after the first returns. Used by the
   * insertions and by every move of the local search, so both keep the same rules.
   */
  check(
    tanker: Tanker,
    trips: Trips,
    changed: readonly [boolean, boolean],
  ): { ok: true; schedules: Schedules } | { ok: false; stage: Stage } {
    for (const [trip, stops] of trips.entries()) {
      const stage = changed[trip] ? this.loadFailure(tanker, stops) : null;
      if (stage) return { ok: false, stage };
    }
    const schedules = this.schedules(tanker, trips);
    const stage = this.timeFailure(schedules, trips, changed);
    return stage ? { ok: false, stage } : { ok: true, schedules };
  }

  /** Window and depot close of the changed trips; a changed first trip rechecks the second. */
  private timeFailure(
    schedules: Schedules,
    trips: Trips,
    changed: readonly [boolean, boolean],
  ): Stage | null {
    const recheck = trips[1].length > 0 && changed[0] && this.checks.has('trip2_recheck');
    return (
      (changed[0] ? this.times.failure(schedules[0], trips[0], 1) : null) ??
      (changed[1] || recheck ? this.times.failure(schedules[1], trips[1], 2) : null)
    );
  }

  /** Eq. 24: inserting k between i and j adds d(i,k) + d(k,j) − d(i,j). */
  private delta(home: string, stops: readonly StopLoad[], position: number, stationId: string) {
    const i = position === 0 ? home : stops[position - 1]!.stationId;
    const j = position === stops.length ? home : stops[position]!.stationId;
    return this.net.km(i, stationId) + this.net.km(stationId, j) - this.net.km(i, j);
  }

  private candidate(
    t: TankerTrips,
    tripNo: 1 | 2,
    position: number,
    stop: StopLoad,
    accept: Accept,
  ): Candidate {
    this.evaluations++;
    const current = tripOf(t, tripNo);
    const trips = withTrip(t, tripNo, inserted(current, position, stop));
    const tanker = t.pair.tanker;
    const checked = this.check(tanker, trips, [tripNo === 1, tripNo === 2]);
    if (!checked.ok) return checked;
    if (!accept(t, trips, checked.schedules)) return { ok: false, stage: 'refused' };
    return {
      ok: true,
      deltaKm: this.delta(tanker.homeWarehouseId, current, position, stop.stationId),
    };
  }

  /** The tankers that may serve this warehouse's stations (BR-18, BR-19), in ID order. */
  private tankersOf(warehouseId: string): TankerTrips[] {
    if (!this.checks.has('home_warehouse')) return this.tankers;
    return this.tankers.filter((t) => t.pair.tanker.homeWarehouseId === warehouseId);
  }

  /** The positions of every trip: no station's insertion checks more candidates than this. */
  get positions(): number {
    return this.tankers.reduce((n, t) => n + t.trips[0].length + t.trips[1].length + 2, 0);
  }

  /** The cheapest feasible position over the trips of one kind; the furthest failure otherwise. */
  private search(tankers: TankerTrips[], tripNo: 1 | 2, stop: StopLoad, accept: Accept) {
    let best: Best | null = null;
    let furthest = -1;
    let refused = false;
    for (const t of tankers) {
      if (tripNo === 2 && t.trips[0].length === 0) continue;
      for (let position = 0; position <= tripOf(t, tripNo).length; position++) {
        const c = this.candidate(t, tripNo, position, stop, accept);
        if (!c.ok && c.stage === 'refused') refused = true;
        else if (!c.ok) furthest = Math.max(furthest, STAGES.indexOf(c.stage as Stage));
        else if (!best || c.deltaKm < best.deltaKm)
          best = { tanker: t, tripNo, position, deltaKm: c.deltaKm };
      }
    }
    return { best, furthest, refused };
  }

  /**
   * Places one station with its quantities: first trips, then second trips. Returns the reason when it fits
   * nowhere: the furthest check any candidate passed (capacity, compartments, window, depot close). When it
   * fits, but `accept` refused every such position because a stop would come after its stockout time, the
   * reason is `window`.
   */
  insert(warehouseId: string, stop: StopLoad, accept: Accept = () => true): Insertion {
    const tankers = this.tankersOf(warehouseId);
    const none = { best: null, furthest: -1, refused: false };
    const first = this.search(tankers, 1, stop, accept);
    const second = first.best ? none : this.search(tankers, 2, stop, accept);
    const found = first.best ?? second.best;
    if (found) {
      const { tanker, tripNo, position } = found;
      tanker.trips = withTrip(tanker, tripNo, inserted(tripOf(tanker, tripNo), position, stop));
      return { ok: true, tanker };
    }
    if (first.refused || second.refused)
      return { ok: false, reason: { code: 'window', warehouseId } };
    const stage = STAGES[Math.max(first.furthest, second.furthest)] ?? 'capacity';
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
