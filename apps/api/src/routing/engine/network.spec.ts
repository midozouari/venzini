import { describe, expect, it } from 'vitest';
import { kitProblem, oneDepot } from '../../testing/routing-kit';
import { floorStep, Network, unloadingMinutes } from './network';

const params = { unloadingBaseMin: 15, unloadingMinPer1000L: 3 };

describe('Eq. 21 unloading time, rounded up to the minute', () => {
  it.each([
    [0, 15],
    [100, 16], // 15.3 → 16
    [500, 17], // 16.5 → 17
    [900, 18], // 17.7 → 18
    [1000, 18], // exactly 18
    [1100, 19], // 18.3 → 19
    [10_500, 47], // 46.5 → 47
  ])('%i L takes %i minutes', (litres, minutes) => {
    expect(unloadingMinutes(litres, params)).toBe(minutes);
  });
});

describe('floorStep (TBL-21: whole 100 L)', () => {
  it.each([
    [99, 0],
    [100, 100],
    [199, 100],
    [10_550, 10_500],
  ])('%i L → %i L', (litres, expected) => {
    expect(floorStep(litres)).toBe(expected);
  });
});

describe('Network', () => {
  it('sorts every list by ID, so the input order never matters', () => {
    const p = kitProblem({
      ...oneDepot([
        { id: 'S2', x: 1, y: 0, fuels: [{ fuel: 'P95', litres: 100 }] },
        { id: 'S1', x: 2, y: 0, fuels: [{ fuel: 'P95', litres: 100 }] },
      ]),
      warehouses: [
        { id: 'W2', x: 5, y: 0, stock: {} },
        { id: 'W1', x: 0, y: 0, stock: {} },
      ],
      tankers: [
        { id: 'T2', home: 'W1', sizes: [5000, 3000] },
        { id: 'T1', home: 'W1', sizes: [1000] },
      ],
    });
    const net = new Network({
      ...p,
      tankers: [...p.tankers].map((t) => ({ ...t, compartments: [...t.compartments].reverse() })),
    });
    expect(net.stations.map((s) => s.stationId)).toEqual(['S2', 'S1']); // by rank
    expect(net.warehouses.map((w) => w.warehouseId)).toEqual(['W1', 'W2']);
    expect(net.tankers.map((t) => [t.tankerId, t.sizes, t.capacityL])).toEqual([
      ['T1', [1000], 1000],
      ['T2', [5000, 3000], 8000],
    ]);
  });

  it('orders warehouses by distance, ties to the lower warehouse ID (Eq. 18, FR-34)', () => {
    const p = kitProblem({
      ...oneDepot([{ id: 'S1', x: 0, y: 0, fuels: [{ fuel: 'P95', litres: 100 }] }]),
      warehouses: [
        { id: 'W3', x: 3, y: 0, stock: {} },
        { id: 'W2', x: 0, y: 3, stock: {} },
        { id: 'W1', x: 1, y: 0, stock: {} },
      ],
    });
    expect(new Network(p).warehousesByDistance('S1')).toEqual(['W1', 'W2', 'W3']);
  });

  it('leaves out warehouses without distances, and reads missing stock as 0', () => {
    const p = kitProblem({
      ...oneDepot([{ id: 'S1', x: 0, y: 0, fuels: [{ fuel: 'P95', litres: 100 }] }]),
      warehouses: [
        { id: 'W1', x: 1, y: 0, stock: { P95: 500 } },
        { id: 'W2', x: 2, y: 0, stock: {} },
      ],
      noDistances: ['W1'],
    });
    const net = new Network(p);
    expect(net.warehousesByDistance('S1')).toEqual(['W2']);
    expect([net.stock('W1', 'P95'), net.stock('W1', 'DIESEL'), net.stock('W9', 'P95')]).toEqual([
      500, 0, 0,
    ]);
  });
});
