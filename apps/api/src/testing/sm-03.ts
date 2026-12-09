// P4-T6: the SM-03 trip state transition table (SDD 5.8; SRS FR-79), every state × every API-08 request,
// shared by the rules' unit test (trip.rules.spec.ts) and the API test (trips-update.e2e-spec.ts), so both
// check the same 16 cells. Tests only: not in the build, not in coverage.
import type { TripStatus, UpdateTripRequest } from '@venzini/contracts';

/** A trip's departure and return on decided 01 Nov: 8 h 45 apart. */
export const SM03_DEP = '2026-11-01T05:00:00.000Z';
export const SM03_RET = '2026-11-01T13:45:00.000Z';

export const SM03_REQUESTS = {
  departure: { actual_departure: SM03_DEP },
  'return only': { actual_return: SM03_RET },
  both: { actual_departure: SM03_DEP, actual_return: SM03_RET },
  cancel: { cancel: true, reason: 'Tanker breakdown' },
} satisfies Record<string, UpdateTripRequest>;

export type Sm03Request = keyof typeof SM03_REQUESTS;

/** [state, request, resulting state or error code, error field]. */
export const SM03_TABLE: [TripStatus, Sm03Request, string, string?][] = [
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
