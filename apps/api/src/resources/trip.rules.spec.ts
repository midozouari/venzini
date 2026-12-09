// P4-T4 trip rules (API-08; SDD 5.6.3, 5.8 SM-03; SRS FR-79, FR-84, BR-29):
// - state transition table: every SM-03 state × every request (departure, return alone, both, cancel);
// - boundary values: departure = now / now + 1 s; return = departure / departure + 1 s; return = now /
//   now + 1 s (the return-in-the-future refusal is a recorded deviation);
// - precondition decision table: plan status × approved stop;
// - FR-84: 8 h 00 → 8 h 45 = +45 min, +9.4 %; an early return; rounding; the latest departure is used;
// - the Trip shape.
// (The database and HTTP: trips-update.e2e-spec.ts.)
import type { TripStatus, UpdateTripRequest } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { VenziniError } from '../core/errors/venzini-error';
import {
  checkApproved,
  nextTrip,
  toTrip,
  type TripRecord,
  tripGapMin,
  tripGapPct,
} from './trip.rules';

const NOW = new Date('2026-11-02T07:00:00.000Z'); // 02 Nov 2026 08:00 Tunis time
const at = (iso: string) => new Date(iso);
const plusS = (d: Date, s: number) => new Date(d.getTime() + s * 1000).toISOString();

const DEP = '2026-11-01T05:00:00.000Z';
const RET = '2026-11-01T13:45:00.000Z';

function trip(over: Partial<TripRecord> = {}): TripRecord {
  return {
    route_id: 'R-09',
    plan_id: 'PL-2204',
    delivery_day: '2026-11-01',
    plan_status: 'decided',
    approved_stops: 2,
    trip_no: 1,
    tanker_id: 'T-03',
    driver_id: 'D-01',
    driver_name: 'Sami B.',
    home_warehouse_id: 'WH-RIV',
    est_departure: at('2026-11-01T05:00:00.000Z'),
    est_return: at('2026-11-01T13:00:00.000Z'), // 8 h 00 estimated
    actual_departure: null,
    actual_return: null,
    trip_status: 'planned',
    time_gap_min: null,
    cancel_reason: null,
    ...over,
  };
}

/** A trip in the given state, with the times that state has. */
function inState(status: TripStatus): TripRecord {
  if (status === 'departed') return trip({ trip_status: status, actual_departure: at(DEP) });
  if (status === 'returned')
    return trip({
      trip_status: status,
      actual_departure: at(DEP),
      actual_return: at(RET),
      time_gap_min: 45,
    });
  if (status === 'cancelled')
    return trip({ trip_status: status, cancel_reason: 'Tanker breakdown' });
  return trip();
}

function errorOf(run: () => unknown): VenziniError {
  try {
    run();
  } catch (e) {
    if (e instanceof VenziniError) return e;
    throw e;
  }
  throw new Error('expected a VenziniError');
}

const REQUESTS: Record<string, UpdateTripRequest> = {
  departure: { actual_departure: DEP },
  'return only': { actual_return: RET },
  both: { actual_departure: DEP, actual_return: RET },
  cancel: { cancel: true, reason: 'Tanker breakdown' },
};

describe('SM-03 state transition table (every state × every request)', () => {
  // [state, request, resulting state or error code, error field]
  const TABLE: [TripStatus, string, string, string?][] = [
    ['planned', 'departure', 'departed'],
    ['planned', 'return only', 'ERR-VAL-01', 'actual_departure'],
    ['planned', 'both', 'returned'],
    ['planned', 'cancel', 'cancelled'],
    ['departed', 'departure', 'departed'],
    ['departed', 'return only', 'returned'],
    ['departed', 'both', 'returned'],
    ['departed', 'cancel', 'ERR-VAL-04'],
    ['returned', 'departure', 'ERR-VAL-04'],
    ['returned', 'return only', 'ERR-VAL-04'],
    ['returned', 'both', 'ERR-VAL-04'],
    ['returned', 'cancel', 'ERR-VAL-04'],
    ['cancelled', 'departure', 'ERR-VAL-04'],
    ['cancelled', 'return only', 'ERR-VAL-04'],
    ['cancelled', 'both', 'ERR-VAL-04'],
    ['cancelled', 'cancel', 'ERR-VAL-04'],
  ];

  it.each(TABLE)('%s + %s → %s', (state, request, expected, field) => {
    const body = REQUESTS[request]!;
    if (expected.startsWith('ERR-')) {
      const e = errorOf(() => nextTrip(inState(state), body, NOW));
      expect(e.code).toBe(expected);
      expect(e.field).toBe(field);
      if (expected === 'ERR-VAL-04') expect(e.params).toEqual({ day: '01 Nov 2026' });
    } else {
      expect(nextTrip(inState(state), body, NOW).trip_status).toBe(expected);
    }
  });

  it('cancel stores the reason and no times or gap', () => {
    expect(nextTrip(trip(), REQUESTS.cancel!, NOW)).toEqual({
      trip_status: 'cancelled',
      actual_departure: null,
      actual_return: null,
      time_gap_min: null,
      cancel_reason: 'Tanker breakdown',
    });
  });

  it('a departure alone on a departed trip corrects it and stays departed, no gap yet', () => {
    const change = nextTrip(
      inState('departed'),
      { actual_departure: '2026-11-01T05:30:00.000Z' },
      NOW,
    );
    expect(change).toMatchObject({
      trip_status: 'departed',
      actual_departure: at('2026-11-01T05:30:00.000Z'),
      actual_return: null,
      time_gap_min: null,
    });
  });
});

describe('time boundary values (fixed now = 02 Nov 2026 08:00 Tunis)', () => {
  it.each([
    ['departure = now', { actual_departure: NOW.toISOString() }, null],
    ['departure = now + 1 s', { actual_departure: plusS(NOW, 1) }, 'actual_departure'],
    ['return = departure', { actual_departure: DEP, actual_return: DEP }, 'actual_return'],
    [
      'return = departure − 1 s',
      { actual_departure: DEP, actual_return: plusS(at(DEP), -1) },
      'actual_return',
    ],
    ['return = departure + 1 s', { actual_departure: DEP, actual_return: plusS(at(DEP), 1) }, null],
    ['return = now', { actual_departure: DEP, actual_return: NOW.toISOString() }, null],
    [
      'return = now + 1 s',
      { actual_departure: DEP, actual_return: plusS(NOW, 1) },
      'actual_return',
    ],
  ])('%s', (_case, body, refusedField) => {
    if (refusedField === null) {
      expect(() => nextTrip(trip(), body, NOW)).not.toThrow();
      return;
    }
    const e = errorOf(() => nextTrip(trip(), body, NOW));
    expect([e.code, e.field]).toEqual(['ERR-VAL-02', refusedField]);
  });

  it('the rules name the field and the rule', () => {
    expect(
      errorOf(() => nextTrip(trip(), { actual_departure: plusS(NOW, 1) }, NOW)).params,
    ).toEqual({
      field: 'Actual departure',
      rule: "can't be in the future",
    });
    expect(
      errorOf(() => nextTrip(trip(), { actual_departure: DEP, actual_return: DEP }, NOW)).params,
    ).toEqual({ field: 'Actual return', rule: 'must be after the departure' });
    expect(
      errorOf(() => nextTrip(trip(), { actual_departure: DEP, actual_return: plusS(NOW, 1) }, NOW))
        .params,
    ).toEqual({ field: 'Actual return', rule: "can't be in the future" });
    expect(errorOf(() => nextTrip(trip(), { actual_return: RET }, NOW)).params).toEqual({
      field: 'Actual departure',
    });
  });

  it('a return is checked against the stored departure when none is sent', () => {
    const departed = trip({ trip_status: 'departed', actual_departure: at(DEP) });
    const e = errorOf(() => nextTrip(departed, { actual_return: DEP }, NOW));
    expect([e.code, e.field]).toEqual(['ERR-VAL-02', 'actual_return']);
  });

  it('there is no earliest allowed time (the documents name none)', () => {
    expect(
      nextTrip(trip(), { actual_departure: '2020-01-01T00:00:00.000Z' }, NOW).trip_status,
    ).toBe('departed');
  });
});

describe('FR-79 precondition decision table: plan status × approved stop', () => {
  it.each([
    ['draft', 0, false],
    ['draft', 1, false],
    ['edited', 1, false],
    ['partly_decided', 1, false],
    ['decided', 0, false],
    ['decided', 1, true],
    ['decided', 3, true],
  ])('plan %s with %i approved stop(s) → allowed %s', (plan_status, approved_stops, allowed) => {
    const run = () => checkApproved(trip({ plan_status, approved_stops }));
    if (allowed) expect(run).not.toThrow();
    else {
      const e = errorOf(run);
      expect([e.code, e.params]).toEqual(['ERR-VAL-04', { day: '01 Nov 2026' }]);
    }
  });
});

describe('FR-84 gap', () => {
  const est = { departure: at('2026-11-01T05:00:00.000Z'), return: at('2026-11-01T13:00:00.000Z') };

  it('8 h 00 estimated, 8 h 45 actual → +45 min, +9.4 % (the FR-84 acceptance example)', () => {
    const change = nextTrip(trip(), REQUESTS.both!, NOW);
    expect(change.time_gap_min).toBe(45);
    expect(toTrip({ ...trip(), ...change })).toMatchObject({ time_gap_min: 45, time_gap_pct: 9.4 });
  });

  it('an early return gives a negative gap: 6 h 20 estimated, 6 h 10 actual → −10 min, −2.6 %', () => {
    const shortEst = { departure: est.departure, return: at('2026-11-01T11:20:00.000Z') };
    const gap = tripGapMin(shortEst, {
      departure: at('2026-11-01T05:05:00.000Z'),
      return: at('2026-11-01T11:15:00.000Z'),
    });
    expect(gap).toBe(-10);
    expect(tripGapPct(gap, shortEst)).toBe(-2.6);
  });

  it.each([
    ['exactly on time', '13:00:00', 0],
    ['29 s late rounds to 0, never −0', '13:00:29', 0],
    ['30 s late rounds up', '13:00:30', 1],
    ['29 s early rounds to 0, never −0', '12:59:31', 0],
  ])('%s', (_case, back, minutes) => {
    const gap = tripGapMin(est, {
      departure: est.departure,
      return: at(`2026-11-01T${back}.000Z`),
    });
    expect(Object.is(gap, minutes)).toBe(true);
    expect(Object.is(tripGapPct(gap, est), minutes === 0 ? 0 : 0.2)).toBe(true);
  });

  it('the gap uses the latest stored departure: a correction before the return counts', () => {
    const departed = trip({ trip_status: 'departed', actual_departure: at(DEP) });
    const corrected = nextTrip(departed, { actual_departure: '2026-11-01T05:30:00.000Z' }, NOW);
    const returned = nextTrip({ ...departed, ...corrected }, { actual_return: RET }, NOW);
    expect(returned.time_gap_min).toBe(15); // 8 h 15 actual
  });

  it('a correction and the return in one request: the gap uses the departure sent', () => {
    const departed = trip({ trip_status: 'departed', actual_departure: at(DEP) });
    const change = nextTrip(
      departed,
      { actual_departure: '2026-11-01T04:45:00.000Z', actual_return: RET },
      NOW,
    );
    expect(change.time_gap_min).toBe(60);
  });

  it('no gap without a return, and no % without an estimated duration', () => {
    expect(tripGapPct(null, est)).toBeNull();
    expect(tripGapPct(10, { departure: est.departure, return: est.departure })).toBeNull();
  });
});

describe('toTrip (the API-08 response)', () => {
  it('maps the record to the Trip shape with ISO times and the gap %', () => {
    expect(toTrip(inState('returned'))).toEqual({
      route_id: 'R-09',
      plan_id: 'PL-2204',
      delivery_day: '2026-11-01',
      trip_no: 1,
      tanker_id: 'T-03',
      driver: { driver_id: 'D-01', full_name: 'Sami B.' },
      home_warehouse_id: 'WH-RIV',
      est_departure: '2026-11-01T05:00:00.000Z',
      est_return: '2026-11-01T13:00:00.000Z',
      actual_departure: DEP,
      actual_return: RET,
      trip_status: 'returned',
      time_gap_min: 45,
      time_gap_pct: 9.4,
      cancel_reason: null,
    });
  });

  it('a planned trip has no actual times and no gap', () => {
    expect(toTrip(trip())).toMatchObject({
      actual_departure: null,
      actual_return: null,
      time_gap_min: null,
      time_gap_pct: null,
    });
  });
});
