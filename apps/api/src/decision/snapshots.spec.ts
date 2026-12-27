// P7 Build 4: the frozen copies of a decision log entry (FR-72, FR-80, TBL-24).
import {
  ActionSnapshot,
  DecidedActionSnapshot,
  DecidedPlanSnapshot,
  PlanSnapshot,
  type PlanView,
} from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import {
  decidedAction,
  decidedPlan,
  inputVersions,
  LoggedEdit,
  loggedEdits,
  recommendedAction,
  recommendedPlan,
  type StoredEdit,
} from './snapshots';

const AT = '2026-11-03T06:10:00.000Z';
const names = {
  fuel: (id: string) => `${id} name`,
  warehouse: (id: string) => `${id} name`,
  window: () => ({ open: '06:00', close: '18:00' }),
};
const stop = (n: number, station_id: string, decision_status = 'approved') => ({
  stop_id: `S-${n}`,
  station_id,
  station_name: `${station_id} name`,
  stop_order: n,
  est_arrival: AT,
  risk_level: 'high',
  hours_to_stockout: 5.5,
  reason: 'High risk.',
  decision_status,
  quantities: [
    { fuel_type_id: 'P95', recommended_l: 4_000, final_l: 3_000 },
    { fuel_type_id: 'DIESEL', recommended_l: 1_000, final_l: 1_000 },
  ],
});
const view = (stops = [stop(1, 'ST001'), stop(2, 'ST002', 'rejected')]) =>
  ({
    plan: {
      plan_id: 'PL-1',
      totals: { km: 41.5, minutes: 296, litres: 8_000, cost_usd: 412.35 },
    },
    routes: [
      {
        tanker_id: 'T-01',
        trip_no: 1,
        driver: { driver_id: 'D-01', full_name: 'Ali B.' },
        home_warehouse_id: 'WH-1',
        load: { capacity_l: 20_000 },
        est_departure: AT,
        est_return: AT,
        totals: { km: 41.5, minutes: 296, cost_usd: 412.35 },
        stops,
      },
    ],
  }) as unknown as PlanView;

describe('one delivery', () => {
  it('the recommendation has the litres of the system, the decision those of the manager', () => {
    const original = recommendedAction(view(), 'ST001', names);
    const final = decidedAction(view(), 'ST001', names, 'Sara M.');
    expect(ActionSnapshot.parse(original)).toEqual(original);
    expect(DecidedActionSnapshot.parse(final)).toEqual(final);
    expect(original.quantities.map((q) => q.litres)).toEqual([4_000, 1_000]);
    expect(final.quantities.map((q) => q.litres)).toEqual([3_000, 1_000]);
    expect(final).toMatchObject({
      station_name: 'ST001 name',
      driver_name: 'Ali B.',
      warehouse_name: 'WH-1 name',
      manager_name: 'Sara M.',
      window_open: '06:00',
      tanker_capacity_l: 20_000,
    });
  });

  it('is strict: an unknown or a missing key is refused', () => {
    const original = recommendedAction(view(), 'ST001', names);
    expect(ActionSnapshot.safeParse({ ...original, password: 'x' }).success).toBe(false);
    const { driver_name: _name, ...without } = original;
    expect(ActionSnapshot.safeParse(without).success).toBe(false);
  });

  it('a station that is not in the plan is an error, not an empty copy', () => {
    expect(() => recommendedAction(view(), 'ST099', names)).toThrow('ST099 is not in plan PL-1');
  });
});

describe('the whole plan', () => {
  it('counts, totals and trips add up on both sides', () => {
    const original = recommendedPlan(view(), names);
    const final = decidedPlan(view(), names, 'Sara M.');
    expect(PlanSnapshot.parse(original)).toEqual(original);
    expect(DecidedPlanSnapshot.parse(final)).toEqual(final);
    expect([original.routes, original.stops, original.total_litres]).toEqual([1, 2, 10_000]);
    expect([final.total_litres, final.trips[0]!.litres]).toEqual([8_000, 8_000]);
    expect(final.trips[0]!.stops.map((s) => s.decision_status)).toEqual(['approved', 'rejected']);
  });

  it('is never written with a pending stop', () => {
    expect(() => decidedPlan(view([stop(1, 'ST001', 'pending')]), names, 'Sara M.')).toThrow(
      'S-1 is not decided',
    );
  });
});

describe('the edits and the versions', () => {
  const side = (stop_order: number, tanker_id: string) => ({
    station_id: 'ST001',
    stops: [
      {
        stop_id: 'S-1',
        station_id: 'ST001',
        route_id: 'R-1',
        tanker_id,
        trip_no: 1,
        stop_order,
        est_arrival: AT,
        quantities: [],
      },
    ],
  });
  const edit = (edit_id: string, kind: StoredEdit['kind']): StoredEdit => ({
    edit_id,
    kind,
    at: AT,
    before: side(1, 'T-01'),
    after: side(2, 'T-02'),
  });
  const fixed = [
    { station_id: 'ST002', fuel_type_id: 'P95', litres: 7_000, recommended_l: 1, edit_id: 'E-3' },
  ];

  it('one sentence each, with the values before and after', () => {
    const edits = loggedEdits(
      [edit('E-1', 'reorder'), edit('E-2', 'move'), edit('E-3', 'quantity')],
      fixed,
      names.fuel,
    );
    expect(edits.map((e) => e.summary)).toEqual([
      'Moved ST001 to stop 2 on tanker T-02.',
      'Moved ST001 to tanker T-02, stop 2.',
      'Set ST002 P95 name to 7,000 L.',
    ]);
    for (const e of edits) expect(LoggedEdit.parse(e)).toEqual(e);
  });

  it('an edit without a sentence is an error', () => {
    expect(() => loggedEdits([edit('E-9', 'reset')], fixed, names.fuel)).toThrow('E-9 (reset)');
    const lost = { ...edit('E-8', 'move'), after: { station_id: 'ST001', stops: [] } };
    expect(() => loggedEdits([lost], [], names.fuel)).toThrow('E-8 (move)');
  });

  it('resources, data and every model', () => {
    expect(
      inputVersions('RV-1', { data_version: 'd-1', model_versions: { cost: 'alg05-1' } }),
    ).toEqual({ resource_version: 'RV-1', data_version: 'd-1', cost: 'alg05-1' });
  });
});
