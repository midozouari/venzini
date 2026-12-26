// P7 Build 1, ALG-07 (SDD 5.9.7, Eq. 35 to 38; FR-75, BR-28): the two examples of the SDD, each binding limit, the
// ties and the edge cases.
import { describe, expect, it } from 'vitest';
import { limitHint } from '../../explanation/edit-reasons';
import type { RoutingProblem } from '../../routing/engine/routing-types';
import { planOf } from '../../testing/plan-kit';
import { kitProblem } from '../../testing/routing-kit';
import { quantityLimit } from './quantity-limit';

interface Case {
  sizes: number[];
  /** What the limited stop gets now, and what the other stop of the trip carries. */
  own: number;
  other: Record<string, number>;
  /** Free space of the station's tank. */
  tankFree: number;
  stock: number;
  fuel?: string;
  station?: string;
  tanker?: string;
}

/** One trip from WH1 with the limited stop (ST014 on T-01 by default) and another one. */
function limitOf({ sizes, own, other, tankFree, stock, ...names }: Case) {
  const { fuel, station, tanker } = { fuel: 'P95', station: 'ST014', tanker: 'T-01', ...names };
  const problem = kitProblem({
    warehouses: [{ id: 'WH1', x: 0, y: 0, stock: { P95: 90_000, DIESEL: 90_000, [fuel]: stock } }],
    stations: [
      { id: station, x: 5, y: 0, fuels: [{ fuel, litres: own }] },
      {
        id: 'ST020',
        x: 9,
        y: 0,
        fuels: Object.entries(other).map(([f, litres]) => ({ fuel: f, litres })),
      },
    ],
    tankers: [{ id: tanker, home: 'WH1', sizes }],
    drivers: { D1: 'WH1' },
  });
  const tank = problem.stations[0]!.fuels[0]! as { levelL: number; capacityL: number };
  tank.capacityL = tank.levelL + tankFree;
  const plan = planOf(problem, { [tanker]: [[station, 'ST020'], []] });
  return { problem, plan, limit: quantityLimit(problem, plan, station, fuel) };
}
const three = [12_000, 12_000, 12_000];

describe('the examples of SDD 5.9.7', () => {
  it('ST014, Petrol 95: min(8,000, 10,500, 12,400) = 8,000 L, set by the tanker', () => {
    const { limit } = limitOf({
      sizes: three,
      own: 5000,
      other: { P95: 28_000 },
      tankFree: 10_500,
      stock: 28_000 + 12_400,
    });
    expect(limit).toEqual({
      maxL: 8000,
      binding: 'tanker',
      tanker: { tankerId: 'T-01', capacityL: 36_000, assignedOtherL: 28_000, freeL: 8000 },
      tank: { freeL: 10_500 },
      warehouse: { warehouseId: 'WH1', freeL: 12_400 },
    });
    expect(limitHint(limit, 'ST014', 'Petrol 95')).toBe(
      'Max for this stop: 8,000 L. Tanker T-01 has 8,000 L left for Petrol 95 (36,000 L capacity, 28,000 L already assigned).',
    );
  });

  it('ST010, Diesel on T-03: min(9,500, 6,300, 14,000) = 6,300 L, set by the tank', () => {
    const { limit } = limitOf({
      station: 'ST010',
      tanker: 'T-03',
      fuel: 'DIESEL',
      sizes: [9500, 9500],
      own: 6000,
      other: { P95: 8000 },
      tankFree: 6300,
      stock: 14_000,
    });
    expect(limit).toEqual({
      maxL: 6300,
      binding: 'tank',
      tanker: { tankerId: 'T-03', capacityL: 19_000, assignedOtherL: 8000, freeL: 9500 },
      tank: { freeL: 6300 },
      warehouse: { warehouseId: 'WH1', freeL: 14_000 },
    });
    expect(limitHint(limit, 'ST010', 'Diesel')).toBe(
      "Max for this stop: 6,300 L. The station's tank has 6,300 L of free space.",
    );
  });
});

describe('the binding limit (Eq. 38)', () => {
  const at = (tanker: number, tank: number, warehouse: number) =>
    limitOf({ sizes: [tanker], own: 1000, other: {}, tankFree: tank, stock: warehouse }).limit;

  it.each([
    [5000, 6000, 7000, 5000, 'tanker'],
    [7000, 5000, 6000, 5000, 'tank'],
    [7000, 6000, 5000, 5000, 'warehouse'],
    [5000, 5000, 5000, 5000, 'tanker'],
    [5000, 5000, 6000, 5000, 'tanker'],
    [5000, 6000, 5000, 5000, 'tanker'],
    [6000, 5000, 5000, 5000, 'tank'],
  ])('tanker %i, tank %i, warehouse %i: %i L, %s', (tanker, tank, warehouse, maxL, binding) => {
    expect(at(tanker, tank, warehouse)).toMatchObject({ maxL, binding });
  });

  it('names the warehouse', () => {
    expect(limitHint(at(7000, 6000, 5000), 'ST014', 'Petrol 95')).toBe(
      'Max for this stop: 5,000 L. WH1 has 5,000 L of Petrol 95 left.',
    );
  });
});

describe('what the trip leaves', () => {
  it('the other fuel keeps the compartments that leave the most room (Eq. 35)', () => {
    const { limit } = limitOf({
      sizes: [10_000, 6000, 4000],
      own: 1000,
      other: { DIESEL: 5000, P95: 2000 },
      tankFree: 90_000,
      stock: 90_000,
    });
    // Diesel takes the 6,000 L compartment; 14,000 L stay for Petrol 95, 2,000 L of them already used.
    expect(limit.tanker).toMatchObject({ freeL: 12_000, assignedOtherL: 7000 });
  });

  it('an already overloaded trip leaves 0 L, by the tanker', () => {
    for (const other of [{ P95: 40_000 }, { DIESEL: 40_000 }] as Record<string, number>[]) {
      const { limit } = limitOf({ sizes: three, own: 1000, other, tankFree: 9000, stock: 90_000 });
      expect(limit).toMatchObject({ maxL: 0, binding: 'tanker' });
    }
  });

  it('counts the stock given to the other stops of the warehouse, not of another one', () => {
    const problem = kitProblem({
      warehouses: [
        { id: 'WH1', x: 0, y: 0, stock: { P95: 20_000 } },
        { id: 'WH2', x: 50, y: 0, stock: { P95: 20_000 } },
      ],
      stations: ['A', 'B', 'C'].map((id, i) => ({
        id,
        x: 20 * i,
        y: 5,
        fuels: [{ fuel: 'P95', litres: 6000 + i * 1000 }],
      })),
      tankers: [
        { id: 'T1', home: 'WH1', sizes: [30_000] },
        { id: 'T2', home: 'WH1', sizes: [30_000] },
        { id: 'T3', home: 'WH2', sizes: [30_000] },
      ],
      drivers: { D1: 'WH1', D2: 'WH1', D3: 'WH2' },
    });
    const plan = planOf(problem, { T1: [['A'], []], T2: [['B'], []], T3: [['C'], []] });
    expect(quantityLimit(problem, plan, 'A', 'P95').warehouse).toEqual({
      warehouseId: 'WH1',
      freeL: 13_000,
    });
  });
});

it('an unknown tank level gives no maximum, and says so (FR-75)', () => {
  const { problem, plan } = limitOf({
    sizes: three,
    own: 1000,
    other: {},
    tankFree: 9000,
    stock: 9000,
  });
  const unknown: RoutingProblem = {
    ...problem,
    stations: problem.stations.map((s) => ({ ...s, fuels: [] })),
  };
  const limit = quantityLimit(unknown, plan, 'ST014', 'P95');
  expect(limit).toMatchObject({ maxL: null, binding: 'unknown', tank: null });
  expect(limitHint(limit, 'ST014', 'Petrol 95')).toBe(
    'Max for this stop: not available. The tank level of ST014 is unknown.',
  );
});

it('a station without a stop is refused', () => {
  const { problem, plan } = limitOf({
    sizes: three,
    own: 1000,
    other: {},
    tankFree: 9000,
    stock: 9000,
  });
  expect(() => quantityLimit(problem, plan, 'ST999', 'P95')).toThrow('No stop of ST999');
});
