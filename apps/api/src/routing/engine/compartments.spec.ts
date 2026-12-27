import { describe, expect, it } from 'vitest';
import { kitTanker } from '../../testing/routing-kit';
import {
  assignCompartments,
  CompartmentCheck,
  compartmentPlan,
  fewestToRemove,
  type Load,
  roomBeside,
  sizeCap,
} from './compartments';
import type { Tanker } from './network';

const tanker = (id: string, sizes: number[]): Tanker => ({
  ...kitTanker({ id, home: 'W1', sizes }),
  sizes,
  capacityL: sizes.reduce((a, b) => a + b, 0),
});

describe('BR-31 compartments: one fuel each, never above its size', () => {
  it('holds a load at the size and refuses one litre more (BVA)', () => {
    expect(assignCompartments([10_000], [['P95', 10_000]])).not.toBeNull();
    expect(assignCompartments([10_000], [['P95', 10_001]])).toBeNull();
  });

  it('never puts two fuels in one compartment, even when the total fits', () => {
    // 6,000 + 3,000 = 9,000 ≤ 10,000 + 2,000, but Diesel cannot have the big compartment too.
    expect(
      assignCompartments(
        [10_000, 2_000],
        [
          ['DIESEL', 3_000],
          ['P95', 6_000],
        ],
      ),
    ).toBeNull();
    expect(
      assignCompartments(
        [10_000, 3_000],
        [
          ['DIESEL', 3_000],
          ['P95', 6_000],
        ],
      ),
    ).toEqual([1, 0]);
  });

  it('uses the fewest compartments, lower positions first on a tie', () => {
    expect(assignCompartments([8000, 8000, 8000], [['P95', 8000]])).toEqual([0, -1, -1]);
    expect(assignCompartments([5000, 8000, 8000], [['P95', 8000]])).toEqual([-1, 0, -1]);
    expect(assignCompartments([5000, 5000], [])).toEqual([-1, -1]);
  });

  it('remembers its answers per tanker and load', () => {
    const check = new CompartmentCheck();
    const t = tanker('T1', [10_000]);
    expect(check.fits(t, [['P95', 10_000]])).toBe(true);
    expect(check.fits(t, [['P95', 10_000]])).toBe(true);
    expect(check.fits(t, [['P95', 10_100]])).toBe(false);
  });
});

describe('roomBeside (Eq. 35)', () => {
  it.each([
    [[10_000, 6000, 4000], [], 20_000],
    [[10_000, 6000, 4000], [['D', 5000]], 14_000],
    [[10_000, 6000, 4000], [['D', 4000]], 16_000],
    [
      [10_000, 6000, 4000],
      [
        ['D', 4001],
        ['L', 4000],
      ],
      10_000,
    ],
    [[10_000, 6000, 4000], [['D', 20_000]], 0],
    [[10_000, 6000, 4000], [['D', 20_001]], 0],
  ] as [number[], Load, number][])('%j beside %j: %i L', (sizes, others, room) => {
    expect(roomBeside(sizes, others)).toBe(room);
  });
});

describe('fewestToRemove (Eq. 30)', () => {
  it.each([
    [
      [6000, 6000],
      [
        ['D', 6000],
        ['P', 6000],
      ],
      [],
    ],
    [
      [6000, 6000],
      [
        ['D', 6000],
        ['P', 6001],
      ],
      [['P', 1]],
    ],
    [
      [6000, 6000],
      [
        ['D', 5000],
        ['P', 7000],
      ],
      [['P', 1000]],
    ],
    [
      [6000, 6000],
      [
        ['D', 7000],
        ['P', 6500],
      ],
      [
        ['D', 1000],
        ['P', 500],
      ],
    ],
    [
      [10_000],
      [
        ['D', 4000],
        ['P', 9000],
      ],
      [['D', 4000]],
    ],
    [[10_000], [], []],
  ] as [number[], Load, Load][])('%j with %j: %j', (sizes, load, removed) => {
    expect(fewestToRemove(sizes, load)).toEqual(removed);
  });
});

describe('the compartment plan of a trip', () => {
  it('fills each fuel in position order, each compartment up to its size', () => {
    // The first assignment with the fewest compartments in the fixed order puts Petrol 95 in position 1.
    expect(
      compartmentPlan(tanker('T1', [9000, 9000, 9000, 9000]), [
        ['DIESEL', 12_000],
        ['P95', 4000],
      ]),
    ).toEqual([
      { position: 1, sizeL: 9000, fuelTypeId: 'P95', litres: 4000 },
      { position: 2, sizeL: 9000, fuelTypeId: 'DIESEL', litres: 9000 },
      { position: 3, sizeL: 9000, fuelTypeId: 'DIESEL', litres: 3000 },
      { position: 4, sizeL: 9000, fuelTypeId: null, litres: 0 },
    ]);
  });

  it('shows an overfill when the load cannot fit (only when a test removes the check)', () => {
    const plan = compartmentPlan(tanker('T1', [1000, 1000]), [['P95', 3000]]);
    expect(plan.map((c) => c.litres)).toEqual([1000, 2000]);
  });
});

describe('point c: the size cap (FR-28, BR-06)', () => {
  it('keeps the whole request when one tanker holds it', () => {
    expect(
      sizeCap(
        [tanker('T1', [10_000, 10_000, 10_000])],
        [
          ['DIESEL', 20_000],
          ['P95', 10_000],
        ],
      ),
    ).toEqual([20_000, 10_000]);
  });

  it('fills the deciding fuel first when both fuels do not fit', () => {
    // 3 × 10,000 L: Diesel (deciding) 25,000 takes all three; Petrol 95 gets nothing on this tanker.
    expect(
      sizeCap(
        [tanker('T1', [10_000, 10_000, 10_000])],
        [
          ['DIESEL', 25_000],
          ['P95', 15_000],
        ],
      ),
    ).toEqual([25_000, 0]);
  });

  it('uses the tanker that carries the most of the request, ties to the lower tanker ID', () => {
    const small = tanker('T1', [8000]);
    const big = tanker('T2', [12_000]);
    expect(sizeCap([small, big], [['P95', 20_000]])).toEqual([12_000]);
    expect(sizeCap([tanker('T1', [9000]), tanker('T2', [9000])], [['P95', 9000]])).toEqual([9000]);
  });

  it('lets the other fuel decide when two tankers both hold all of the deciding fuel', () => {
    // Both carry Diesel 10,000; T1 then has 5,000 L left for Petrol 95, T2 8,000 L: T2's cap, despite its ID.
    const request = [
      ['DIESEL', 10_000],
      ['P95', 10_000],
    ] as const;
    const t1 = tanker('T1', [10_000, 5_000]);
    const t2 = tanker('T2', [10_000, 8_000]);
    expect(sizeCap([t1, t2], request)).toEqual([10_000, 8_000]);
  });

  it('keeps the first tanker on a tie: the same cap whichever tanker comes second', () => {
    // A tie means equal amounts, so the cap is the lower tanker ID's (tankers come in ID order) and equal.
    const request = [
      ['DIESEL', 10_000],
      ['P95', 10_000],
    ] as const;
    const t1 = tanker('T1', [10_000, 5_000]);
    const t2 = tanker('T2', [5_000, 10_000]);
    expect(sizeCap([t1, t2], request)).toEqual([10_000, 5_000]);
    expect(sizeCap([t1, t2], request)).toEqual(sizeCap([t1], request));
  });

  it('keeps a small urgent request whole although the other fuel would give a larger total', () => {
    // One 10,000 L compartment: Diesel (deciding) 4,000 or Petrol 95 10,000. Diesel wins: 4,000 + 0.
    expect(
      sizeCap(
        [tanker('T1', [10_000])],
        [
          ['DIESEL', 4_000],
          ['P95', 10_000],
        ],
      ),
    ).toEqual([4_000, 0]);
  });

  it('rounds the cap down to whole 100 L and gives 0 without a tanker', () => {
    expect(sizeCap([tanker('T1', [7_550])], [['P95', 9000]])).toEqual([7_500]);
    expect(sizeCap([], [['P95', 9000]])).toEqual([0]);
  });
});
