// API-08 trip rules (SDD 5.6.3, 5.8 SM-03; SRS FR-79, FR-84, BR-29), kept free of Nest and the database
// so every transition, boundary and gap can be tested on its own.
import {
  displayDay,
  round1,
  type Trip,
  type TripStatus,
  type UpdateTripRequest,
} from '@venzini/contracts';
import { VenziniError } from '../core/errors/venzini-error';

/** A trip as read (and row-locked) for API-08: the route's trip columns, its plan and approved stops. */
export interface TripRecord {
  route_id: string;
  plan_id: string;
  delivery_day: string;
  plan_status: string;
  /** The plan is the day's current plan (`plan.is_current`). */
  plan_is_current: boolean;
  approved_stops: number;
  trip_no: number;
  tanker_id: string;
  driver_id: string;
  driver_name: string;
  home_warehouse_id: string;
  est_departure: Date;
  est_return: Date;
  actual_departure: Date | null;
  actual_return: Date | null;
  trip_status: TripStatus;
  time_gap_min: number | null;
  cancel_reason: string | null;
}

/** The trip columns API-08 writes, besides who and when (trip_updated_by, trip_updated_at). */
export interface TripChange {
  trip_status: TripStatus;
  actual_departure: Date | null;
  actual_return: Date | null;
  time_gap_min: number | null;
  cancel_reason: string | null;
}

/** 409 ERR-VAL-04 for the trip's day (the SDD's code for "trip not approved or already returned"). */
function notChangeable(trip: TripRecord): VenziniError {
  return new VenziniError('ERR-VAL-04', { day: displayDay(trip.delivery_day) });
}

function timeError(field: 'actual_departure' | 'actual_return', rule: string): VenziniError {
  const label = field === 'actual_departure' ? 'Actual departure' : 'Actual return';
  return new VenziniError('ERR-VAL-02', { field: label, rule }, { field });
}

/**
 * FR-79 precondition: the trip belongs to the day's current plan, that plan is decided (status `decided`
 * only; a partly decided plan is not) and the route has at least one approved stop: the trips API-P3
 * lists. Otherwise 409 ERR-VAL-04.
 */
export function checkApproved(trip: TripRecord): void {
  const approved = trip.plan_is_current && trip.plan_status === 'decided';
  if (!approved || trip.approved_stops < 1) throw notChangeable(trip);
}

/**
 * FR-84 gap in whole minutes: actual duration (return − departure) − estimated duration. Never −0.
 */
export function tripGapMin(
  est: { departure: Date; return: Date },
  actual: { departure: Date; return: Date },
): number {
  const minutes = (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000;
  const gap = minutes(actual.departure, actual.return) - minutes(est.departure, est.return);
  return Math.round(gap) + 0;
}

/**
 * FR-84 gap in % of the estimated duration, one decimal, from the stored minutes (TBL-19 stores no %):
 * 8 h 00 estimated, 8 h 45 actual → 45 min → 9.4. Null without a gap or an estimated duration.
 */
export function tripGapPct(
  gapMin: number | null,
  est: { departure: Date; return: Date },
): number | null {
  const estMin = (est.return.getTime() - est.departure.getTime()) / 60_000;
  if (gapMin === null || estMin <= 0) return null;
  return round1((gapMin / estMin) * 100) + 0;
}

/** SM-03 cancel: only a planned trip (BR-29: before departure); otherwise 409. */
function cancelled(trip: TripRecord, reason: string): TripChange {
  if (trip.trip_status !== 'planned') throw notChangeable(trip);
  return {
    trip_status: 'cancelled',
    actual_departure: null,
    actual_return: null,
    time_gap_min: null,
    cancel_reason: reason,
  };
}

/**
 * FR-79 time rules, in the mock's order: a departure is needed (400 ERR-VAL-01), not in the future; a
 * return after the departure and not in the future (the deviation). Returns the departure to store.
 */
function checkTimes(departure: Date | null, ret: Date | null, now: Date): Date {
  if (!departure)
    throw new VenziniError(
      'ERR-VAL-01',
      { field: 'Actual departure' },
      { field: 'actual_departure' },
    );
  if (departure > now) throw timeError('actual_departure', "can't be in the future");
  if (ret && ret <= departure) throw timeError('actual_return', 'must be after the departure');
  if (ret && ret > now) throw timeError('actual_return', "can't be in the future");
  return departure;
}

/**
 * SM-03 for one API-08 request, after the precondition (`checkApproved`):
 * - cancel: only while planned → cancelled with the reason; otherwise 409;
 * - times on a returned or cancelled trip: 409 (read-only);
 * - times: the departure is the one sent or the one stored (a correction until the return, FR-79);
 *   none → 400 ERR-VAL-01; in the future → 400; a return must be after the departure and, as Venzini
 *   adds (sdd-deviations.md), not in the future; a return sets `returned` and the gap from the latest
 *   departure (FR-84); a departure alone sets `departed`.
 */
export function nextTrip(trip: TripRecord, body: UpdateTripRequest, now: Date): TripChange {
  if (body.cancel === true) return cancelled(trip, body.reason);
  if (trip.trip_status === 'returned' || trip.trip_status === 'cancelled')
    throw notChangeable(trip);

  const ret = body.actual_return ? new Date(body.actual_return) : null;
  const departure = checkTimes(
    body.actual_departure ? new Date(body.actual_departure) : trip.actual_departure,
    ret,
    now,
  );
  if (!ret)
    return {
      trip_status: 'departed',
      actual_departure: departure,
      actual_return: null,
      time_gap_min: null,
      cancel_reason: null,
    };
  return {
    trip_status: 'returned',
    actual_departure: departure,
    actual_return: ret,
    time_gap_min: tripGapMin(
      { departure: trip.est_departure, return: trip.est_return },
      { departure, return: ret },
    ),
    cancel_reason: null,
  };
}

/** The API's Trip (SDD 5.6.3, the shape the Trips screen reads) of a trip record. */
export function toTrip(trip: TripRecord): Trip {
  const est = { departure: trip.est_departure, return: trip.est_return };
  return {
    route_id: trip.route_id,
    plan_id: trip.plan_id,
    delivery_day: trip.delivery_day,
    trip_no: trip.trip_no,
    tanker_id: trip.tanker_id,
    driver: { driver_id: trip.driver_id, full_name: trip.driver_name },
    home_warehouse_id: trip.home_warehouse_id,
    est_departure: trip.est_departure.toISOString(),
    est_return: trip.est_return.toISOString(),
    actual_departure: trip.actual_departure?.toISOString() ?? null,
    actual_return: trip.actual_return?.toISOString() ?? null,
    trip_status: trip.trip_status,
    time_gap_min: trip.time_gap_min,
    time_gap_pct: tripGapPct(trip.time_gap_min, est),
    cancel_reason: trip.cancel_reason,
  };
}
