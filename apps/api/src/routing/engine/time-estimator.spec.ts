import { describe, expect, it } from 'vitest';
import { type KitStation, kitProblem, oneDepot } from '../../testing/routing-kit';
import { Network } from './network';
import { TimeEstimator, type TripStop } from './time-estimator';

// W1 at 0 km; S1 at 10 km (10 min), S2 at 20 km. 1,000 L unload in 18 minutes (Eq. 21).
function setup(s1: Partial<KitStation> = {}, s2: Partial<KitStation> = {}, stockout?: number) {
  const problem = kitProblem(
    oneDepot([
      { id: 'S1', x: 10, y: 0, fuels: [{ fuel: 'P95', litres: 1000 }], ...s1 },
      { id: 'S2', x: 20, y: 0, fuels: [{ fuel: 'P95', litres: 1000 }], ...s2 },
    ]),
  );
  const stations = problem.stations.map((s) =>
    s.stationId === 'S1' && stockout !== undefined ? { ...s, stockoutMin: stockout } : s,
  );
  const net = new Network({ ...problem, stations });
  return new TimeEstimator(net, problem.params);
}

const one: TripStop[] = [{ stationId: 'S1', litres: 1000 }];
const two: TripStop[] = [...one, { stationId: 'S2', litres: 1000 }];

describe('Eq. 20 and 21: arrival, wait, unloading, return', () => {
  it('arrives after driving, unloads, drives back (FR-78: return = departure + driving + unloading)', () => {
    const s = setup().forward('W1', one, 300);
    expect(s).toEqual({
      departureMin: 300,
      arrivals: [310],
      waits: [0],
      unloads: [18],
      returnMin: 338,
    });
  });

  it('waits when it reaches a station before its window opens (open − 1, open)', () => {
    expect(setup({ open: 311 }).forward('W1', one, 300)).toMatchObject({
      arrivals: [311],
      waits: [1],
    });
    expect(setup({ open: 310 }).forward('W1', one, 300)).toMatchObject({
      arrivals: [310],
      waits: [0],
    });
  });
});

describe('BR-07 and BR-23: the time rules of a trip', () => {
  it('accepts an arrival at the window close and refuses one a minute later', () => {
    const at = setup({ close: 310 });
    expect(at.failure(at.forward('W1', one, 300), one, 1)).toBeNull();
    const late = setup({ close: 309 });
    expect(late.failure(late.forward('W1', one, 300), one, 1)).toBe('window');
  });

  it('accepts a second trip back at 22:00 and refuses one back at 22:01 (Eq. 22)', () => {
    const t = setup({ close: 1439 });
    expect(t.failure(t.forward('W1', one, 1282), one, 2)).toBeNull(); // back at 1320
    expect(t.failure(t.forward('W1', one, 1283), one, 2)).toBe('depot_close'); // back at 1321
  });

  it('lets a first trip end after 22:00 (BR-23: a trip may span days)', () => {
    const t = setup({ close: 1439 });
    expect(t.failure(t.forward('W1', one, 1300), one, 1)).toBeNull();
  });

  it('skips the switched-off rules (tests only)', () => {
    const net = new Network(
      kitProblem(
        oneDepot([{ id: 'S1', x: 10, y: 0, fuels: [{ fuel: 'P95', litres: 1000 }], close: 300 }]),
      ),
    );
    const t = new TimeEstimator(net, net.problem.params, { window: false, depotClose: false });
    expect(t.failure(t.forward('W1', one, 1300), one, 2)).toBeNull();
  });
});

describe('point d: the departure moves as late as possible without changing the return', () => {
  it('absorbs a wait before the first stop', () => {
    const t = setup({ open: 400 });
    const earliest = t.forward('W1', one, 300);
    expect(earliest).toMatchObject({ arrivals: [400], waits: [90], returnMin: 428 });
    expect(t.shifted('W1', one, earliest)).toEqual({
      departureMin: 390,
      arrivals: [400],
      waits: [0],
      unloads: [18],
      returnMin: 428,
    });
  });

  it('keeps a mid-route wait it cannot remove, and reports it (deviation from FR-78)', () => {
    const t = setup({ close: 320 }, { open: 600 });
    const shifted = t.shifted('W1', two, t.forward('W1', two, 300));
    expect(shifted).toMatchObject({ departureMin: 310, arrivals: [320, 600], waits: [0, 252] });
    expect(shifted.returnMin).toBe(t.forward('W1', two, 300).returnMin);
  });

  it('never makes a stop reach a station after its stockout when it was reached before', () => {
    const t = setup({}, { open: 600 }, 315);
    expect(t.shifted('W1', two, t.forward('W1', two, 300)).arrivals[0]).toBe(315);
  });

  it('ignores the stockout of a stop that was already late', () => {
    const t = setup({ close: 320 }, { open: 600 }, 305);
    expect(t.shifted('W1', two, t.forward('W1', two, 300)).arrivals[0]).toBe(320);
  });

  it('changes nothing for an empty trip', () => {
    const t = setup();
    const empty = t.forward('W1', [], 300);
    expect(t.shifted('W1', [], empty)).toBe(empty);
  });
});
