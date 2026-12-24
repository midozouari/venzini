// TimeEstimator (SDD module table; ALG-04 Eq. 20–22, FR-78, BR-23). A trip leaves its home warehouse,
// visits its stops in order and returns.
// - Eq. 20: arrival at j = max(window open, departure from i + driving i → j); it must not be after the
//   window closes (BR-07).
// - Eq. 21: unloading = 15 + 3 × litres ÷ 1000 minutes, rounded up to the minute (unloadingMinutes).
// - Eq. 22: a second trip leaves at the earliest 30 minutes after the first returns and is back by 22:00.
//   The first trip leaves at 05:00 at the earliest and may end after 22:00 or on the next day (BR-23).
//
// Point d (docs/sdd-deviations.md, P6-T2): feasibility uses the earliest departure. The final departure is
// then moved as late as possible without changing the return time, any window or any stockout status, so
// waits before an opening are absorbed by leaving later. A wait that remains is reported on its stop.
import { DEPOT_CLOSE_MIN, type Network, unloadingMinutes } from './network';
import type { RoutingParams } from './routing-types';

export interface TripStop {
  stationId: string;
  /** All fuels together (Eq. 21). */
  litres: number;
}

export interface Schedule {
  departureMin: number;
  arrivals: readonly number[];
  waits: readonly number[];
  unloads: readonly number[];
  returnMin: number;
}

export type TimeFailure = 'window' | 'depot_close';

export class TimeEstimator {
  constructor(
    private readonly net: Network,
    private readonly params: RoutingParams,
    private readonly checks: { window: boolean; depotClose: boolean } = {
      window: true,
      depotClose: true,
    },
  ) {}

  /** Eq. 20 and 21 from a given departure. */
  forward(home: string, stops: readonly TripStop[], departureMin: number): Schedule {
    const arrivals: number[] = [];
    const waits: number[] = [];
    const unloads: number[] = [];
    let at = home;
    let clock = departureMin;
    for (const stop of stops) {
      const reached = clock + this.net.minutes(at, stop.stationId);
      const arrival = Math.max(this.net.station(stop.stationId).windowOpenMin, reached);
      const unload = unloadingMinutes(stop.litres, this.params);
      arrivals.push(arrival);
      waits.push(arrival - reached);
      unloads.push(unload);
      clock = arrival + unload;
      at = stop.stationId;
    }
    return {
      departureMin,
      arrivals,
      waits,
      unloads,
      returnMin: clock + this.net.minutes(at, home),
    };
  }

  /** The first broken time rule of a trip leaving at `departureMin`, or null (BR-07, BR-23). */
  failure(schedule: Schedule, stops: readonly TripStop[], tripNo: 1 | 2): TimeFailure | null {
    if (
      this.checks.window &&
      stops.some((s, i) => schedule.arrivals[i]! > this.net.station(s.stationId).windowCloseMin)
    )
      return 'window';
    if (this.checks.depotClose && tripNo === 2 && schedule.returnMin > DEPOT_CLOSE_MIN)
      return 'depot_close';
    return null;
  }

  /**
   * Point d: the latest departure (not before the earliest) that keeps the return time, every arrival inside
   * its window and every stop reached before its stockout that was reached before it from the earliest
   * departure. Backward pass of the latest arrival allowed at each stop, then Eq. 20 again.
   */
  shifted(home: string, stops: readonly TripStop[], earliest: Schedule): Schedule {
    if (stops.length === 0) return earliest;
    let latest = Infinity;
    let next = home;
    let nextLatest = earliest.returnMin;
    for (let i = stops.length - 1; i >= 0; i--) {
      const s = this.net.station(stops[i]!.stationId);
      const stockout =
        s.stockoutMin !== null && earliest.arrivals[i]! <= s.stockoutMin
          ? Math.floor(s.stockoutMin)
          : Infinity;
      latest = Math.min(
        s.windowCloseMin,
        stockout,
        nextLatest - earliest.unloads[i]! - this.net.minutes(s.stationId, next),
      );
      next = s.stationId;
      nextLatest = latest;
    }
    const departure = Math.max(earliest.departureMin, latest - this.net.minutes(home, next));
    return this.forward(home, stops, departure);
  }
}
