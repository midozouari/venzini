// P7 Build 3: what the next plans remember of a rejected delivery, and the summary of its re-plan (FR-82, D-23).
import { describe, expect, it } from 'vitest';
import type { StoredPlan, StoredStop } from './plan-view';
import { rejectStation, replanSummary } from './rejection';

const stop = (id: string, prefix: string, decision_status = 'pending', fuels = ['P95']) =>
  ({
    stop_id: `${prefix}-${id}`,
    station_id: id,
    risk_level: 'high',
    hours_to_stockout: 5.5,
    decision_status,
    quantities: fuels.map((fuel_type_id) => ({ fuel_type_id, recommended_l: 100, final_l: 100 })),
  }) as unknown as StoredStop;
const planOf = (plan_id: string, stops: StoredStop[], unserved: [string, string][] = []) =>
  ({
    plan_id,
    routes: [{ stops }],
    unserved: unserved.map(([station_id, fuel_type_id]) => ({ station_id, fuel_type_id })),
  }) as unknown as StoredPlan;

describe('rejectStation', () => {
  it('keeps the risk, and every fuel the station does not get, once', () => {
    const a = stop('A', 'old', 'pending', ['P95', 'DIESEL']);
    const plan = planOf(
      'PL-1',
      [a],
      [
        ['A', 'SP98'],
        ['A', 'P95'],
        ['B', 'P95'],
      ],
    );
    expect(rejectStation({ fixed: [], rejected: [] }, plan, a).rejected).toEqual([
      {
        station_id: 'A',
        risk_level: 'high',
        hours_to_stockout: 5.5,
        fuel_type_ids: ['P95', 'DIESEL', 'SP98'],
      },
    ]);
  });

  it('adds to the earlier rejections, and drops the fixed litres of that station only', () => {
    const a = stop('A', 'old');
    const fixed = ['A', 'B'].map((station_id) => ({
      station_id,
      fuel_type_id: 'P95',
      litres: 1,
      recommended_l: 100,
      edit_id: 'E-1',
    }));
    const before = rejectStation({ fixed: [], rejected: [] }, planOf('PL-0', []), stop('C', 'x'));
    const next = rejectStation({ ...before, fixed }, planOf('PL-1', [a]), a);
    expect(next.rejected.map((r) => r.station_id)).toEqual(['C', 'A']);
    expect(next.fixed.map((f) => f.station_id)).toEqual(['B']);
  });
});

describe('replanSummary', () => {
  it('names the approvals kept and lost by their new stop IDs, the stations served anew and the approved ones lost', () => {
    const before = planOf('PL-1', [
      stop('A', 'old'),
      stop('B', 'old', 'approved'),
      stop('C', 'old', 'approved'),
      stop('D', 'old'),
      stop('F', 'old', 'approved'),
      stop('G', 'old'),
    ]);
    const after = planOf('PL-2', [
      stop('B', 'new', 'approved'),
      stop('C', 'new'),
      stop('D', 'new'),
      stop('E', 'new'),
    ]);
    expect(replanSummary(before, after, 'old-A')).toEqual({
      previous_plan_id: 'PL-1',
      not_dispatched: { station_id: 'A', risk_level: 'high' },
      kept_approved: ['new-B'],
      returned_to_pending: ['new-C'],
      newly_served: ['E'],
      // F was approved; G was only recommended.
      no_longer_served: [{ station_id: 'F', risk_level: 'high' }],
    });
  });
});
