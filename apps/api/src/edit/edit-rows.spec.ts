// P7 Build 2: a request against the plan (API-13), the risk rows, the snapshots of plan_edit and the answer of
// API-14, without the database. The plan: T1 (trips 1 and 2) and T2 load at W1, T3 at W2.
import { Limits, type RouteEditRequest } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { VenziniError } from '../core/errors/venzini-error';
import type { RoutingProblem } from '../routing/engine/routing-types';
import type { StoredPlan, StoredRoute, StoredStop } from '../routing/plan-view';
import { EditSnapshot, editSnapshots, limitsView, riskRows } from './edit-rows';
import { type MoveEdit, requestedMove } from './edit-request';

const stop = (station: string, order: number, minute = 0): StoredStop =>
  ({
    stop_id: `S-${station}`,
    station_id: station,
    stop_order: order,
    est_arrival: new Date(Date.UTC(2026, 10, 3, 7, minute)),
    quantities: [{ fuel_type_id: 'P95', recommended_l: 5000, final_l: 4000 }],
  }) as unknown as StoredStop;

const route = (tanker_id: string, trip_no: number, stops: StoredStop[]): StoredRoute =>
  ({
    route_id: `R-${tanker_id}-${trip_no}`,
    tanker_id,
    trip_no,
    stops,
    // Today's warehouse, which an edit never reads.
    home_warehouse_id: 'moved since',
  }) as unknown as StoredRoute;

const planOf = (...routes: StoredRoute[]) => ({ routes }) as StoredPlan;
const plan = planOf(
  route('T1', 1, [stop('A', 1), stop('B', 2), stop('C', 3)]),
  route('T1', 2, [stop('D', 1)]),
  route('T2', 1, []),
  route('T3', 1, [stop('E', 1)]),
);
const problem = {
  tankers: [
    { tankerId: 'T1', homeWarehouseId: 'W1' },
    { tankerId: 'T2', homeWarehouseId: 'W1' },
    { tankerId: 'T3', homeWarehouseId: 'W2' },
  ],
} as unknown as RoutingProblem;

const reorder = (stop_id: string, position: number): MoveEdit => ({
  kind: 'reorder',
  expected_version: 1,
  stop_id,
  position,
});
const move = (stop_id: string, to_route_id: string, position: number): MoveEdit => ({
  kind: 'move',
  expected_version: 1,
  stop_id,
  to_route_id,
  position,
});

describe('requestedMove', () => {
  it.each([
    ['reorder to the first place', reorder('S-C', 1), 'C', 'T1', 1, 1],
    ['reorder to the last place', reorder('S-A', 3), 'A', 'T1', 1, 3],
    ['move to the end of a trip (n + 1)', move('S-A', 'R-T1-2', 2), 'A', 'T1', 2, 2],
    ['move to an empty trip', move('S-A', 'R-T2-1', 1), 'A', 'T2', 1, 1],
  ])('%s', (_, edit, stationId, tankerId, tripNo, position) => {
    expect(requestedMove(plan, problem, edit)).toEqual({
      stationId,
      to: { tankerId, tripNo },
      position,
    });
  });

  it('dropped where it was: nothing to do', () => {
    expect(requestedMove(plan, problem, reorder('S-B', 2))).toBeNull();
  });

  it.each([
    ['an unknown stop', reorder('S-X', 1), 'ERR-API-01', undefined, undefined],
    ['an unknown route', move('S-A', 'R-X', 1), 'ERR-API-01', undefined, undefined],
    [
      'its own route',
      move('S-A', 'R-T1-1', 2),
      'ERR-VAL-02',
      'to_route_id',
      'To route ID: must be another route',
    ],
    [
      'a tanker of another warehouse, whatever the position',
      move('S-A', 'R-T3-1', 99),
      'WARN-EDIT-01',
      undefined,
      'This tanker loads at another warehouse. Stations can only move between tankers of W1.',
    ],
    [
      'a reorder past the end (n + 1)',
      reorder('S-A', 4),
      'ERR-VAL-02',
      'position',
      'Position: must be between 1 and 3',
    ],
    [
      'a move past the end (n + 2)',
      move('S-A', 'R-T1-2', 3),
      'ERR-VAL-02',
      'position',
      'Position: must be between 1 and 2',
    ],
  ] as const)('refuses %s', (_, edit, code, field, text) => {
    let error: unknown;
    try {
      requestedMove(plan, problem, edit as Exclude<RouteEditRequest, { kind: 'reset' }>);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(VenziniError);
    expect(error).toMatchObject({ code, field });
    if (text) expect((error as VenziniError).text).toBe(text);
  });
});

describe('riskRows: the IDs of the stored plan and the measured value (TBL-22)', () => {
  const trip = { tankerId: 'T1', tripNo: 2 } as const;
  const affected = { trips: [trip], stations: ['D'], segments: [{ ...trip, index: 0 }] };

  it.each([
    [{ type: 'RISK-04', severity: 'low', stationId: 'D', lateMin: 12, affected }, 12],
    [{ type: 'RISK-05', severity: 'low', increase: 150, pct: 1.2, affected }, 1.2],
    [
      {
        type: 'RISK-03',
        severity: 'high',
        stationId: 'D',
        arrivalMin: 1300,
        openMin: 300,
        closeMin: 1200,
        affected,
      },
      null,
    ],
  ] as const)('%j', (risk, measured) => {
    const [row] = riskRows(plan, [risk], (id) => id);
    expect(row).toMatchObject({
      type: risk.type,
      severity: risk.severity,
      measured_value: measured,
      affected: { routes: ['R-T1-2'], stops: ['S-D'], segments: ['R-T1-2#0'] },
    });
    expect(row!.reason).not.toBe('');
  });
});

describe('editSnapshots (TBL-23: changed stops only)', () => {
  it('keeps the stops whose tanker, trip, place or arrival changed, before and after', () => {
    const after = planOf(
      route('T1', 1, [stop('A', 1), stop('C', 2)]),
      route('T1', 2, [stop('D', 1, 30)]),
      route('T2', 1, [stop('B', 1)]),
      route('T3', 1, [stop('E', 1)]),
    );
    const both = editSnapshots(plan, after, 'B');
    expect(EditSnapshot.parse(both.before)).toEqual(both.before);
    expect(both.before.stops.map((s) => s.station_id)).toEqual(['B', 'C', 'D']);
    expect(both.after.stops.map((s) => s.station_id)).toEqual(['C', 'D', 'B']);
    expect(both.after).toMatchObject({ station_id: 'B' });
    expect(both.after.stops[2]).toEqual({
      stop_id: 'S-B',
      station_id: 'B',
      route_id: 'R-T2-1',
      tanker_id: 'T2',
      trip_no: 1,
      stop_order: 1,
      est_arrival: '2026-11-03T07:00:00.000Z',
      quantities: [{ fuel_type_id: 'P95', litres: 4000 }],
    });
  });

  it('new IDs alone are not a change (the first edit copies the plan)', () => {
    const copy = planOf(
      ...plan.routes.map((r) => ({
        ...r,
        route_id: `${r.route_id}-copy`,
        stops: r.stops.map((s) => ({ ...s, stop_id: `${s.stop_id}-copy` })),
      })),
    );
    expect(editSnapshots(plan, copy, null).after).toEqual({ station_id: null, stops: [] });
  });
});

describe('limitsView (API-14)', () => {
  const tanker = { tankerId: 'T-01', capacityL: 36_000, assignedOtherL: 28_000, freeL: 8000 };
  const warehouse = { warehouseId: 'WH-RIV', freeL: 52_000 };

  it('is the example of SDD 5.6.4', () => {
    const view = limitsView(
      { maxL: 8000, binding: 'tanker', tanker, tank: { freeL: 11_800 }, warehouse },
      'ST014',
      'Premium 95',
    );
    expect(Limits.parse(view)).toMatchObject({
      max_l: 8000,
      binding_limit: 'tanker',
      limits: {
        tanker: {
          tanker_id: 'T-01',
          capacity_l: 36_000,
          assigned_other_l: 28_000,
          free_l: 8000,
        },
        tank: { free_storage_l: 11_800 },
        warehouse: { warehouse_id: 'WH-RIV', remaining_l: 52_000 },
      },
    });
    expect(view.hint).toMatch(/^Max for this stop: 8,000 L\./);
  });

  it('says that the tank level is unknown', () => {
    const view = limitsView(
      { maxL: null, binding: 'unknown', tanker, tank: null, warehouse },
      'ST014',
      'Premium 95',
    );
    expect([view.max_l, view.binding_limit, view.limits.tank]).toEqual([null, 'unknown', null]);
    expect(view.hint).toContain('ST014');
  });
});
