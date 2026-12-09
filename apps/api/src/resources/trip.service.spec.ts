// P4-T4 TripService.update (API-08; SDD 5.6.3, SEQ-08, 5.10.3):
// - order: one transaction, the trip row locked first, then 404 / precondition / SM-03 / times, then the
//   write; nothing written on any refusal;
// - the write carries the dispatcher and the clock's time (fixed clock, never the system time);
// - the day lock is never taken (a decided day keeps recording trips): the service runs no SQL of its
//   own on the transaction, so neither lockDay nor a raw pg_advisory_xact_lock can slip in.
// P4-T5 TripService.list (API-P3): the page asked for, each record as a Trip with the gap %.
// (The rules: trip.rules.spec.ts; the database and HTTP: trips-update.e2e-spec.ts.)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenziniError } from '../core/errors/venzini-error';
import type { SessionUser } from '../core/security/session-user';
import { FixedClock } from '../testing/fixed-clock';
import type { TripRepository } from './trip.repository';
import type { TripRecord } from './trip.rules';
import { TripService } from './trip.service';

const NOW = '2026-11-02T07:00:00.000Z';

const actor: SessionUser = {
  id: 'u-1',
  fullName: 'Karim B.',
  role: 'dispatcher',
  sessionId: 's-1',
};

function record(over: Partial<TripRecord> = {}): TripRecord {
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
    est_return: new Date('2026-11-01T13:00:00.000Z'),
    actual_departure: null,
    actual_return: null,
    trip_status: 'planned',
    time_gap_min: null,
    cancel_reason: null,
    ...over,
  };
}

const calls: string[] = [];

/** The SQL the service itself runs on the transaction (lockDay would run pg_advisory_xact_lock here). */
const txSql: string[] = [];
const recordSql = async (sql: TemplateStringsArray) => {
  txSql.push(sql.join('?'));
  return [];
};
/** A fake transaction client: prints as "tx" in `calls`, records any raw SQL run on it. */
const tx = { toString: () => 'tx', $executeRaw: recordSql, $queryRaw: recordSql };

function service(trip: TripRecord | null) {
  const repo = {
    transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => {
      calls.push('begin');
      const result = await work(tx);
      calls.push('commit');
      return result;
    }),
    lockTrip: vi.fn(async (tx: unknown, id: string) => {
      calls.push(`lockTrip ${String(tx)} ${id}`);
      return trip;
    }),
    updateTrip: vi.fn(async (tx: unknown) => {
      calls.push(`updateTrip ${String(tx)}`);
    }),
    listForDay: vi.fn(async () => ({ items: trip ? [trip] : [], total: trip ? 7 : 0 })),
  };
  return { repo, svc: new TripService(repo as unknown as TripRepository, new FixedClock(NOW)) };
}

async function errorOf(p: Promise<unknown>): Promise<VenziniError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof VenziniError) return e;
    throw e;
  }
  throw new Error('expected a VenziniError');
}

beforeEach(() => {
  calls.length = 0;
  txSql.length = 0;
});

describe('TripService.update', () => {
  it('locks the trip row, then writes in the same transaction, with the dispatcher and the clock time', async () => {
    const { repo, svc } = service(record());
    const trip = await svc.update('R-09', { actual_departure: '2026-11-01T05:10:00.000Z' }, actor);

    expect(calls).toEqual(['begin', 'lockTrip tx R-09', 'updateTrip tx', 'commit']);
    expect(repo.updateTrip).toHaveBeenCalledWith(tx, 'R-09', {
      trip_status: 'departed',
      actual_departure: new Date('2026-11-01T05:10:00.000Z'),
      actual_return: null,
      time_gap_min: null,
      cancel_reason: null,
      trip_updated_by: 'u-1',
      trip_updated_at: new Date(NOW),
    });
    expect(trip).toMatchObject({ route_id: 'R-09', trip_status: 'departed' });
  });

  it('"now" is the clock\'s: a departure one second after it is refused', async () => {
    const { repo, svc } = service(record());
    const e = await errorOf(
      svc.update('R-09', { actual_departure: '2026-11-02T07:00:01.000Z' }, actor),
    );
    expect([e.code, e.field]).toEqual(['ERR-VAL-02', 'actual_departure']);
    expect(repo.updateTrip).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown trip', null, 'ERR-API-01'],
    ['a plan that is not decided', record({ plan_status: 'partly_decided' }), 'ERR-VAL-04'],
    ['a decided plan that is not current', record({ plan_is_current: false }), 'ERR-VAL-04'],
    ['no approved stop', record({ approved_stops: 0 }), 'ERR-VAL-04'],
    ['a returned trip', record({ trip_status: 'returned' }), 'ERR-VAL-04'],
  ])('%s → %s, nothing written', async (_case, trip, code) => {
    const { repo, svc } = service(trip);
    const e = await errorOf(
      svc.update('R-09', { actual_departure: '2026-11-01T05:10:00.000Z' }, actor),
    );
    expect(e.code).toBe(code);
    expect(calls).toEqual(['begin', 'lockTrip tx R-09']);
    expect(repo.updateTrip).not.toHaveBeenCalled();
  });

  it('the precondition comes before the time rules: undecided plan + future time → 409', async () => {
    const { svc } = service(record({ plan_status: 'draft' }));
    const e = await errorOf(
      svc.update('R-09', { actual_departure: '2026-11-05T05:00:00.000Z' }, actor),
    );
    expect(e.code).toBe('ERR-VAL-04');
  });

  it('never takes the day lock (SDD 5.10.3): no SQL of its own on the transaction', async () => {
    const { svc } = service(record());
    await svc.update('R-09', { cancel: true, reason: 'Tanker breakdown' }, actor);
    await svc.update('R-09', { actual_departure: '2026-11-01T05:10:00.000Z' }, actor);
    expect(txSql).toEqual([]);
  });
});

describe('TripService.list (API-P3)', () => {
  it('asks the repository for the page and maps each trip with the FR-84 gap %', async () => {
    const returned = record({
      trip_status: 'returned',
      actual_departure: new Date('2026-11-01T05:00:00.000Z'),
      actual_return: new Date('2026-11-01T13:45:00.000Z'),
      time_gap_min: 45,
    });
    const { repo, svc } = service(returned);
    const list = await svc.list({ day: '2026-11-01', page: 2, page_size: 1 });
    expect(repo.listForDay).toHaveBeenCalledWith('2026-11-01', 2, 1);
    expect(list).toMatchObject({ page: 2, page_size: 1, total: 7 });
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ route_id: 'R-09', time_gap_min: 45, time_gap_pct: 9.4 });
  });

  it('an empty day is an empty page', async () => {
    const { svc } = service(null);
    expect(await svc.list({ day: '2026-11-03', page: 1, page_size: 50 })).toEqual({
      items: [],
      page: 1,
      page_size: 50,
      total: 0,
    });
  });
});
