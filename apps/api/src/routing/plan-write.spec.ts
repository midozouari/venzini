// P7 Build 2: the locks and the checks of a write, in order; the status rule (SM-01); the approvals kept (D-23,
// SM-02). The real locks are tested on two connections in test/api/plan-edits-races.e2e-spec.ts.
import { describe, expect, it } from 'vitest';
import type { Prisma } from '../generated/prisma/client';
import { VenziniError } from '../core/errors/venzini-error';
import type { NewPlan, NewRoute, NewStop } from './plan-rows';
import { checkPlan, keepApprovals, lockPlan, planStatus } from './plan-write';

interface Row {
  status: string;
  version: number;
}

/** A transaction that records what it is asked, in order. */
function fakeTx({
  known = true,
  current = { status: 'draft', version: 4 },
  locked = false,
}: { known?: boolean; current?: Row | null; locked?: boolean } = {}) {
  const asked: string[] = [];
  const tx = {
    plan: {
      findUnique: () => {
        asked.push('day');
        return Promise.resolve(known ? { delivery_day: new Date('2026-11-03') } : null);
      },
    },
    $executeRaw: (sql: TemplateStringsArray) => {
      asked.push(sql.join('?').includes('pg_advisory_xact_lock') ? 'day lock' : 'other');
      return Promise.resolve(1);
    },
    $queryRaw: (sql: TemplateStringsArray, ...values: unknown[]) => {
      if (sql.join('?').includes('resource_day_is_locked')) {
        asked.push('resources');
        return Promise.resolve([{ locked }]);
      }
      // The lock is a piece of SQL among the values: none for a check without locks.
      const locks = values.some((v) => (v as { sql?: string }).sql === 'FOR UPDATE');
      asked.push(locks ? 'row lock' : 'row');
      return Promise.resolve(current ? [current] : []);
    },
  };
  return { asked, tx: tx as unknown as Prisma.TransactionClient };
}

const refusal = async (options: Parameters<typeof fakeTx>[0], version = 4) => {
  const { tx, asked } = fakeTx(options);
  try {
    await lockPlan(tx, 'PL-1', version);
    return { code: null, asked };
  } catch (error) {
    return { code: (error as VenziniError).code, asked };
  }
};

describe('lockPlan', () => {
  it('takes the day lock, then the row lock, then checks', async () => {
    expect(await refusal({})).toEqual({
      code: null,
      asked: ['day', 'day lock', 'row lock', 'resources'],
    });
  });

  it('checkPlan asks the same without any lock (before the queue)', async () => {
    const { tx, asked } = fakeTx();
    await checkPlan(tx, 'PL-1', 4);
    expect(asked).toEqual(['day', 'row', 'resources']);
    await expect(checkPlan(tx, 'PL-1', 3)).rejects.toMatchObject({ code: 'ERR-API-03' });
  });

  it.each([
    ['an unknown plan, before any lock', { known: false }, 4, 'ERR-API-01'],
    ['a replaced plan', { current: null }, 4, 'ERR-API-03'],
    ['a decided plan', { current: { status: 'decided', version: 4 } }, 4, 'ERR-VAL-04'],
    [
      'a decided plan, before its version',
      { current: { status: 'decided', version: 5 } },
      4,
      'ERR-VAL-04',
    ],
    ['a day with locked resources', { locked: true }, 4, 'ERR-VAL-04'],
    ['an older version', {}, 3, 'ERR-API-03'],
    ['a newer version', {}, 5, 'ERR-API-03'],
  ] as const)('refuses %s', async (_, options, version, code) => {
    expect((await refusal(options, version)).code).toBe(code);
  });

  it('an unknown plan takes no lock', async () => {
    expect((await refusal({ known: false })).asked).toEqual(['day']);
  });

  it('a partly decided plan can still be changed (Q1)', async () => {
    const { code } = await refusal({ current: { status: 'partly_decided', version: 4 } });
    expect(code).toBeNull();
  });
});

describe('planStatus (SM-01)', () => {
  const stops = (...all: NewStop['decision_status'][]) =>
    all.map((decision_status) => ({ decision_status }));

  it.each([
    ['optimal', stops('pending', 'pending'), 0, 'draft'],
    ['edited', stops('pending', 'pending'), 0, 'edited'],
    ['optimal', stops('approved', 'pending'), 0, 'partly_decided'],
    ['edited', stops('approved', 'pending'), 0, 'partly_decided'],
    ['optimal', stops('rejected', 'pending'), 0, 'partly_decided'],
    ['optimal', stops('pending'), 1, 'partly_decided'],
    ['optimal', stops('approved', 'approved'), 0, 'decided'],
    ['edited', stops('approved', 'rejected'), 0, 'decided'],
    ['optimal', stops('rejected'), 0, 'decided'],
    ['optimal', stops(), 2, 'decided'], // everything rejected one by one (FR-82)
    ['optimal', stops(), 0, 'draft'], // nobody needs fuel: nothing was decided (BR-01)
  ] as const)('%s, %j, %i rejected → %s', (kind, all, rejected, status) => {
    expect(planStatus(kind, all, rejected)).toBe(status);
  });
});

const AT = new Date('2026-11-03T07:00:00.000Z');
const DECIDED = new Date('2026-11-02T09:00:00.000Z');
const minuteLater = new Date(AT.getTime() + 60_000);

const stop = (over: Partial<NewStop> = {}): NewStop => ({
  station_id: 'ST001',
  stop_order: 1,
  est_arrival: AT,
  wait_min: 0,
  priority_rank: 1,
  risk_level: 'low',
  hours_to_stockout: null,
  reason: '',
  uncertain: false,
  quantities: [
    { fuel_type_id: 'P95', recommended_l: 5000, final_l: 5000 },
    { fuel_type_id: 'DIESEL', recommended_l: 3000, final_l: 3000 },
  ],
  decision_status: 'approved',
  decided_at: DECIDED,
  ...over,
});

const planOf = (s: NewStop, route: Partial<NewRoute> = {}): NewPlan => ({
  time_limited: false,
  unserved: [],
  notes: {} as NewPlan['notes'],
  total_km: 1,
  total_minutes: 1,
  total_litres: 1,
  total_cost_usd: null,
  routes: [{ tanker_id: 'T-01', trip_no: 1, ...route, stops: [s] } as NewRoute],
});

const after = (current: NewPlan, next: NewPlan) => {
  const { decision_status, decided_at } = keepApprovals(current, next).routes[0]!.stops[0]!;
  return [decision_status, decided_at];
};

describe('keepApprovals (D-23, SM-02)', () => {
  const approved = planOf(stop());
  const [p95, diesel] = stop().quantities as [
    NewStop['quantities'][number],
    NewStop['quantities'][number],
  ];

  it.each([
    ['nothing', approved],
    ['only its place on the trip', planOf(stop({ stop_order: 2 }))],
    ['only the order of its fuels', planOf(stop({ quantities: [diesel, p95] }))],
    ['only its wait', planOf(stop({ wait_min: 5 }))],
  ])('kept, with its date, when %s changes', (_, next) => {
    expect(after(approved, next)).toEqual(['approved', DECIDED]);
  });

  it.each([
    ['its tanker', planOf(stop(), { tanker_id: 'T-02' })],
    ['its arrival, by 1 minute', planOf(stop({ est_arrival: minuteLater }))],
    [
      'its litres, by 1 L',
      planOf(stop({ quantities: [{ ...p95, final_l: p95.final_l - 1 }, diesel] })),
    ],
    ['one of its fuels', planOf(stop({ quantities: [p95] }))],
  ])('back to pending when only %s changes', (_, next) => {
    expect(after(approved, next)).toEqual(['pending', null]);
  });

  it('a pending delivery stays pending, even when the other plan had it approved', () => {
    const pending = planOf(stop({ decision_status: 'pending', decided_at: null }));
    expect(after(pending, approved)).toEqual(['pending', null]);
  });

  it('a station the current plan does not serve is pending', () => {
    expect(after(planOf(stop({ station_id: 'ST002' })), approved)).toEqual(['pending', null]);
  });

  it('changes neither plan it is given', () => {
    const next = planOf(stop({ est_arrival: minuteLater }));
    keepApprovals(approved, next);
    expect(next.routes[0]!.stops[0]!.decision_status).toBe('approved');
  });
});
