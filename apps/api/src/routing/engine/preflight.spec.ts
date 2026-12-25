import { describe, expect, it } from 'vitest';
import { type KitProblem, kitProblem, oneDepot } from '../../testing/routing-kit';
import { Network } from './network';
import { missingResources, pairTankers } from './preflight';

const S1 = { id: 'S1', x: 5, y: 0, fuels: [{ fuel: 'P95', litres: 1000 }] };

function run(extra: Partial<KitProblem>) {
  const net = new Network(kitProblem(oneDepot([S1], extra)));
  const pairing = pairTankers(net);
  return { pairing, missing: missingResources(net, pairing) };
}

const W2 = { id: 'W2', x: 10, y: 0, stock: { P95: 50_000 } };

describe('FR-35 tanker-driver pairs', () => {
  it('pairs tankers and drivers of the same warehouse in ID order; the rest have no driver', () => {
    const { pairing } = run({
      tankers: [
        { id: 'T3', home: 'W1', sizes: [10_000] },
        { id: 'T1', home: 'W1', sizes: [10_000] },
        { id: 'T2', home: 'W1', sizes: [10_000] },
        { id: 'T9', home: 'W9', sizes: [10_000] }, // a warehouse not in the problem
      ],
      drivers: { D2: 'W1', D1: 'W1' },
    });
    expect(pairing.pairs.get('W1')!.map((p) => [p.tanker.tankerId, p.driverId])).toEqual([
      ['T1', 'D1'],
      ['T2', 'D2'],
    ]);
    expect(pairing.unpaired).toEqual(['T3', 'T9']);
  });
});

describe('FR-39 ERR-PLAN-01: the missing critical resources, named (equivalence classes)', () => {
  it('nothing missing', () => {
    expect(run({}).missing).toEqual([]);
  });

  it('no tanker', () => {
    expect(run({ tankers: [] }).missing).toEqual(['tankers']);
  });

  it('no driver', () => {
    expect(run({ drivers: {} }).missing).toEqual(['drivers']);
  });

  it('neither, both named', () => {
    expect(run({ tankers: [], drivers: {} }).missing).toEqual(['tankers', 'drivers']);
  });

  it('tankers and drivers, but never at the same warehouse', () => {
    expect(
      run({
        warehouses: [{ id: 'W1', x: 0, y: 0, stock: { P95: 9000 } }, W2],
        drivers: { D1: 'W2' },
      }).missing,
    ).toEqual(['pairs']);
  });

  it('no stock of a needed fuel anywhere (99 L is not stock: BVA)', () => {
    expect(
      run({ warehouses: [{ id: 'W1', x: 0, y: 0, stock: { P95: 99, DIESEL: 50_000 } }] }).missing,
    ).toEqual(['stock']);
    expect(run({ warehouses: [{ id: 'W1', x: 0, y: 0, stock: { P95: 100 } }] }).missing).toEqual(
      [],
    );
  });

  it('pairs only at W1 and stock only at W2: no warehouse has both', () => {
    expect(run({ warehouses: [{ id: 'W1', x: 0, y: 0, stock: {} }, W2] }).missing).toEqual([
      'pair_and_stock',
    ]);
  });

  it('stock missing at one warehouse only does not stop the plan (FR-39, SC-03c)', () => {
    const both = { ...W2, stock: { P95: 50_000 } };
    expect(
      run({
        warehouses: [
          { id: 'W1', x: 0, y: 0, stock: { P95: 50_000 } },
          { ...both, stock: {} },
        ],
        tankers: [
          { id: 'T1', home: 'W1', sizes: [10_000] },
          { id: 'T2', home: 'W2', sizes: [10_000] },
        ],
        drivers: { D1: 'W1', D2: 'W2' },
      }).missing,
    ).toEqual([]);
  });

  it('nothing to deliver: no stock check, an empty plan (FR-37)', () => {
    const net = new Network(
      kitProblem(oneDepot([], { warehouses: [{ id: 'W1', x: 0, y: 0, stock: {} }] })),
    );
    expect(missingResources(net, pairTankers(net))).toEqual([]);
  });

  it('a station without distances asks for nothing the preflight counts', () => {
    const net = new Network(
      kitProblem(
        oneDepot([S1], { warehouses: [{ id: 'W1', x: 0, y: 0, stock: {} }], noDistances: ['S1'] }),
      ),
    );
    expect(missingResources(net, pairTankers(net))).toEqual([]);
  });
});
