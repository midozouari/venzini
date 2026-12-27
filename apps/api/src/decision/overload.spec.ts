// P7 Build 4: which trip blocks an approval, and the refusal it gives (FR-77, BR-21, BR-31).
import type { PlanView } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { blockingTrip, overloadError } from './overload';

type RouteView = PlanView['routes'][number];

const trip = (
  route_id: string,
  tanker_id: string,
  sizes: number[],
  loads: Record<string, number>[],
) =>
  ({
    route_id,
    tanker_id,
    load: {
      capacity_l: sizes.reduce((a, b) => a + b, 0),
      assigned_l: loads.flatMap((l) => Object.values(l)).reduce((a, b) => a + b, 0),
      compartments: sizes.map((size_l, i) => ({ position: i + 1, size_l })),
    },
    stops: loads.map((l) => ({
      quantities: Object.entries(l).map(([fuel_type_id, final_l]) => ({ fuel_type_id, final_l })),
    })),
  }) as unknown as RouteView;

const viewOf = (routes: RouteView[], risks: [blocks: boolean, routes: string[]][]) =>
  ({
    routes,
    risks: risks.map(([blocks_approval, r]) => ({ blocks_approval, affected: { routes: r } })),
  }) as unknown as PlanView;

describe('blockingTrip', () => {
  const routes = [
    trip('R-1', 'T-1', [5_000], [{ P95: 1 }]),
    trip('R-2', 'T-2', [5_000], [{ P95: 5_001 }]),
    trip('R-3', 'T-2', [5_000], [{ P95: 1 }]),
  ];
  const view = viewOf(routes, [
    [false, ['R-1']],
    [true, ['R-2']],
  ]);

  it('blocks both trips of the tanker and the whole plan, not another tanker', () => {
    expect(blockingTrip(view, 'T-2')?.route_id).toBe('R-2');
    expect(blockingTrip(view)?.route_id).toBe('R-2');
    expect(blockingTrip(view, 'T-1')).toBeUndefined();
  });

  it('nothing blocks without RISK-01', () => {
    expect(blockingTrip(viewOf(routes, [[false, ['R-2']]]))).toBeUndefined();
  });
});

describe('overloadError', () => {
  const name = (id: string) => ({ DIESEL: 'Diesel', P95: 'Petrol 95' })[id] ?? id;

  it('1 L too much: names the load, the capacity and what to remove', () => {
    const error = overloadError(
      trip('R-1', 'T-03', [6_000, 6_000], [{ P95: 7_000 }, { P95: 5_001 }]),
      name,
    );
    expect([error.code, error.text]).toEqual([
      'ERR-PLAN-04',
      'Tanker T-03 is overloaded: 12,001 L on a 12,000 L tanker. Remove 1 L before approving.',
    ]);
  });

  it('the total fits but not its compartments: names the fuel; a fuel set to 0 loads nothing', () => {
    const error = overloadError(
      trip('R-1', 'T-03', [6_000, 6_000], [{ P95: 7_000, SP98: 0 }, { DIESEL: 5_000 }]),
      name,
    );
    expect(error.text).toBe(
      'Tanker T-03 is overloaded: its load does not fit its compartments. Remove 1,000 L of Petrol 95 before approving.',
    );
  });
});
