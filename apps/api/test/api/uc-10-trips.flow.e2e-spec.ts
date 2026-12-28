// P4-T6 flow test of UC-10 "Record trip times" (Requirement Elicitation 10, UC-10; SRS FR-79, FR-84,
// BR-29; SDD SEQ-08, SM-03, API-08, API-P3; TC-FR-79, TC-FR-84), step by step through the real API and
// PostgreSQL, on the demo clock (02 Nov 2026 08:00 Tunis time). The steps run in order and build on each
// other, as the dispatcher would on decided 01 Nov:
// precondition (decided plan) → main flow 1-4 → alternative flow (correct a time) → exception (return before
// departure) → postcondition (returned, read-only) → FR-84 alternative flow (cancelled trip, no gap) → roles.
// The precondition "at least one approved trip" for a route without an approved stop is in
// trips-update.e2e-spec.ts (preconditions table): the seed has no such route.
// Cancel is not in UC-10: it comes from SDD SM-03 and API-08 (sdd-deviations.md).
import {
  CSRF_HEADER,
  CSRF_VALUE,
  round1,
  Trip,
  TripList,
  type Resources,
} from '@venzini/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { FixedClock } from '../../src/testing/fixed-clock';
import { DRAFT_ROUTE_ID, insertDraftPlan } from '../support/draft-plan';
import { useApiSuite, type Role } from '../support/api-suite';

const NOW = '2026-11-02T07:00:00.000Z';
const DAY = '2026-11-01'; // decided, with trips to record

const suite = useApiSuite({ clock: new FixedClock(NOW) });

const atMin = (iso: string, min: number) => new Date(Date.parse(iso) + min * 60_000).toISOString();
const minutes = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 60_000;

async function list(role: Role = 'dispatcher'): Promise<TripList> {
  const res = await suite
    .http()
    .get(`/api/v1/trips?day=${DAY}`)
    .set('Cookie', await suite.loginAs(role));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return TripList.parse(res.body);
}

async function patch(routeId: string, body: object, role: Role = 'dispatcher') {
  return suite
    .http()
    .patch(`/api/v1/trips/${routeId}`)
    .set(CSRF_HEADER, CSRF_VALUE)
    .set('Cookie', await suite.loginAs(role))
    .send(body);
}

async function inList(routeId: string, role: Role = 'dispatcher'): Promise<Trip> {
  return (await list(role)).items.find((t) => t.route_id === routeId)!;
}

/** The tanker's open trip as the resources of a later day show it (FR-79: open until the return). */
async function openTripOf(tankerId: string): Promise<Resources['tankers'][number]['open_trip']> {
  const res = await suite
    .http()
    .get('/api/v1/resources/2026-11-03')
    .set('Cookie', await suite.loginAs('dispatcher'));
  return (res.body as Resources).tankers.find((t) => t.tanker_id === tankerId)!.open_trip;
}

describe('UC-10 Record trip times: the dispatcher records when a tanker leaves and returns', () => {
  let trip: Trip; // the trip the dispatcher records (step 1)
  let other: Trip; // a second planned trip, cancelled in the FR-84 alternative flow
  let karimId: string;
  let departure: string;

  beforeAll(async () => {
    const r = await suite.db.query<{ id: string }>(
      `SELECT id::text FROM app_user WHERE login = 'karim.b'`,
    );
    karimId = r.rows[0]!.id;
  });

  it('precondition (FR-79): a trip of a plan that is not decided yet is refused with 409 ERR-VAL-04', async () => {
    await insertDraftPlan(suite.db);
    const res = await patch(DRAFT_ROUTE_ID, { actual_departure: '2026-11-01T05:00:00Z' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'ERR-VAL-04',
      message: 'The plan for 03 Nov 2026 is already decided. This data can no longer be changed.',
    });
  });

  it('step 1 (FR-84, API-P3): opens the trips of the decided day and selects a planned trip', async () => {
    const trips = (await list()).items;
    const planned = trips.filter((t) => t.trip_status === 'planned');
    expect(planned.length).toBeGreaterThanOrEqual(2);
    [trip, other] = planned as [Trip, Trip];
    expect(trip).toMatchObject({ actual_departure: null, actual_return: null, time_gap_min: null });
  });

  it('step 2 (FR-79, SM-03): enters the actual departure; the trip is departed, stored with user and time, and open', async () => {
    departure = atMin(trip.est_departure, 10);
    const res = await patch(trip.route_id, { actual_departure: departure });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Trip.parse(res.body)).toMatchObject({
      trip_status: 'departed',
      actual_departure: departure,
    });
    expect(await inList(trip.route_id)).toMatchObject({
      trip_status: 'departed',
      actual_departure: departure,
    });

    const stored = await suite.db.query<{ by: string; at: Date }>(
      `SELECT trip_updated_by::text AS by, trip_updated_at AS at FROM route WHERE route_id = $1`,
      [trip.route_id],
    );
    expect(stored.rows[0]).toEqual({ by: karimId, at: new Date(NOW) });
    expect(await openTripOf(trip.tanker_id)).toEqual({
      route_id: trip.route_id,
      delivery_day: DAY,
    });
  });

  it('alternative flow "wrong time entered" (FR-79): corrects the departure before the return', async () => {
    departure = atMin(trip.est_departure, 5);
    const res = await patch(trip.route_id, { actual_departure: departure });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ trip_status: 'departed', actual_departure: departure });
  });

  it('exception "return before departure" (FR-79): refused with 400 ERR-VAL-02 naming actual_return; nothing changed', async () => {
    const before = await inList(trip.route_id);
    const res = await patch(trip.route_id, { actual_return: atMin(departure, -1) });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'actual_return' });
    expect(await inList(trip.route_id)).toEqual(before);
  });

  it('steps 3-4 (FR-79, FR-84, SEQ-08): enters the return; the trip is returned with its gap stored and shown', async () => {
    const estimated = minutes(trip.est_departure, trip.est_return);
    const ret = atMin(departure, estimated + 30); // 30 min longer than estimated
    const res = await patch(trip.route_id, { actual_return: ret });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const expected = {
      trip_status: 'returned',
      actual_departure: departure,
      actual_return: ret,
      time_gap_min: 30,
      time_gap_pct: round1((30 / estimated) * 100),
    };
    expect(res.body).toMatchObject(expected);
    expect(await inList(trip.route_id)).toMatchObject(expected);
    const stored = await suite.db.query<{ gap: number }>(
      `SELECT time_gap_min AS gap FROM route WHERE route_id = $1`,
      [trip.route_id],
    );
    expect(stored.rows[0]!.gap).toBe(30);
    expect(await openTripOf(trip.tanker_id)).toBeNull(); // no longer open
  });

  it('postcondition (SM-03, FR-79): the returned trip is read-only; a correction or a cancel gets 409', async () => {
    const before = await inList(trip.route_id);
    for (const body of [
      { actual_departure: departure },
      { actual_return: atMin(departure, 60) },
      { cancel: true, reason: 'Too late' },
    ]) {
      const res = await patch(trip.route_id, body);
      expect([res.status, res.body.error.code]).toEqual([409, 'ERR-VAL-04']);
    }
    expect(await inList(trip.route_id)).toEqual(before);
  });

  it('FR-84 alternative flow "cancelled trip": a planned trip cancelled with a reason has no gap', async () => {
    const res = await patch(other.route_id, { cancel: true, reason: 'Tanker breakdown' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const expected = {
      trip_status: 'cancelled',
      cancel_reason: 'Tanker breakdown',
      actual_departure: null,
      actual_return: null,
      time_gap_min: null,
      time_gap_pct: null,
    };
    expect(res.body).toMatchObject(expected);
    expect(await inList(other.route_id)).toMatchObject(expected);
  });

  it('roles (FR-79, FR-84): the manager sees the times and the gap but cannot record; the admin cannot read', async () => {
    expect(await inList(trip.route_id, 'manager')).toEqual(await inList(trip.route_id));
    const res = await patch(other.route_id, { actual_departure: departure }, 'manager');
    expect([res.status, res.body.error.code]).toEqual([403, 'ERR-AUTH-04']);
    const admin = await suite
      .http()
      .get(`/api/v1/trips?day=${DAY}`)
      .set('Cookie', await suite.loginAs('admin'));
    expect(admin.status).toBe(403);
  });
});
