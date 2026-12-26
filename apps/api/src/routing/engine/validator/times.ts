// PlanValidator, times: legs (BR-25), Eq. 20 and 21 (FR-78), windows (BR-07) and the two trips (BR-23).
import type { PlannedRoute, PlannedStop, RoutingProblem, RoutingStation } from '../routing-types';
import type { Report } from './violation';
import { sum, type View } from './view';

// The validator's own copies of the fixed SDD values (BR-23, Eq. 22).
const OPEN = 5 * 60;
const CLOSE = 22 * 60;
const RELOAD = 30;

/** BR-25: the segments are home → stops → home, with the matrix's km and minutes, and the km are their sum. */
function checkSegments(v: View, r: PlannedRoute, points: readonly string[], report: Report) {
  const label = `${r.tankerId} trip ${r.tripNo}`;
  const chain =
    v.edited && r.stops.length === 0
      ? []
      : points.slice(1).map((to, i) => ({ from: points[i]!, to }));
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
    // Before the opening the tanker waits (Eq. 20): only a late arrival can come from an edit.
    report(
      'BR-07',
      `${stationId} reached at ${arrivalMin}, window ${open}–${close}`,
      arrivalMin > close ? { type: 'RISK-03', stationId } : undefined,
    );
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
export function checkTimes(v: View, r: PlannedRoute, report: Report) {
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

/** BR-23 for one tanker: at most one first and one second trip, and never a second without a first. */
const wrongTrips = (trips: readonly PlannedRoute[], first: number, second: number) =>
  trips.length > 2 || first > 1 || second > 1 || (second > 0 && first === 0);

function checkTankerTrips(
  tanker: string,
  trips: readonly PlannedRoute[],
  edited: boolean,
  report: Report,
) {
  const first = trips.filter((t) => t.tripNo === 1);
  const second = trips.filter((t) => t.tripNo === 2);
  if (wrongTrips(trips, first.length, second.length))
    report('BR-23', `${tanker}: trips ${trips.map((t) => t.tripNo).join(', ')}`);
  // A trip emptied by an edit does not leave: it delays nothing and is never late.
  const leaves = (t: PlannedRoute) => !edited || t.stops.length > 0;
  const one = first.find(leaves);
  const two = second.find(leaves);
  if (one && one.departureMin < OPEN) report('BR-23', `${tanker} leaves before 05:00`);
  if (!one || !two) return;
  if (two.departureMin < one.returnMin + RELOAD)
    report('BR-23', `${tanker}: second trip leaves before the reload ends`);
  if (two.returnMin > CLOSE) report('BR-23', `${tanker}: second trip back after 22:00`);
}

/** BR-23: at most a first and a second trip; 05:00, reload and 22:00. */
export function checkTrips(v: View, report: Report) {
  const byTanker = new Map<string, PlannedRoute[]>();
  for (const r of v.result.routes)
    byTanker.set(r.tankerId, [...(byTanker.get(r.tankerId) ?? []), r]);
  for (const [tanker, trips] of byTanker) checkTankerTrips(tanker, trips, v.edited, report);
}
