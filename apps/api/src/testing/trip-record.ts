import type { TripRecord } from '../resources/trip.rules';

/** A planned trip of decided 01 Nov, for the tests of the trip rules and of TripService. Tests only. */
export function tripRecord(over: Partial<TripRecord> = {}): TripRecord {
  return {
    route_id: 'R-09',
    plan_id: 'PL-2204',
    delivery_day: '2026-11-01',
    plan_status: 'decided',
    plan_is_current: true,
    approved_stops: 2,
    trip_no: 1,
    tanker_id: 'T-03',
    driver_id: 'D-01',
    driver_name: 'Sami B.',
    home_warehouse_id: 'WH-RIV',
    est_departure: new Date('2026-11-01T05:00:00.000Z'),
    est_return: new Date('2026-11-01T13:00:00.000Z'), // 8 h 00 estimated
    actual_departure: null,
    actual_return: null,
    trip_status: 'planned',
    time_gap_min: null,
    cancel_reason: null,
    ...over,
  };
}
