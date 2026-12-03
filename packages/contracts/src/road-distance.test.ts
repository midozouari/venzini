// ALG-09 (SDD 5.9.9): Floyd-Warshall on small hand-made networks, and the one rounding rule.
import { describe, expect, it } from 'vitest';
import {
  buildDistanceMatrix,
  distanceBetween,
  haversineKm,
  type Road,
  roadMinutes,
  roadSpeedKmh,
  shortestPath,
  toDistanceEntries,
} from './road-distance';

const road = (a: string, b: string, km: number): Road => ({ a, b, km, minutes: roadMinutes(km) });
const at = (m: ReturnType<typeof buildDistanceMatrix>, from: string, to: string) => ({
  km: m.km[m.ids.indexOf(from)]![m.ids.indexOf(to)]!,
  minutes: m.minutes[m.ids.indexOf(from)]![m.ids.indexOf(to)]!,
});

describe('Equation 39: road speed and driving time', () => {
  it('drives 50 km/h up to 12 km and 70 km/h above', () => {
    expect([roadSpeedKmh(12), roadSpeedKmh(12.01)]).toEqual([50, 70]);
    expect(roadMinutes(10)).toBe(12);
    expect(roadMinutes(14)).toBe(12);
    expect(roadMinutes(35)).toBe(30);
  });

  it('measures the straight line with the haversine formula', () => {
    // 0.01° of latitude is about 1.11 km.
    expect(
      haversineKm({ id: 'a', lat: 36.8, lon: 10.2 }, { id: 'b', lat: 36.81, lon: 10.2 }),
    ).toBeCloseTo(1.112, 3);
  });
});

describe('buildDistanceMatrix (Equations 40-42)', () => {
  // SDD 5.9.9 example: the road through k (5.2 + 6.1 = 11.3 km) beats the direct road of 14.0 km.
  const sdd = buildDistanceMatrix(
    ['i', 'j', 'k'],
    [road('i', 'j', 14), road('i', 'k', 5.2), road('k', 'j', 6.1)],
  );

  it('relaxes i→j through k: 11.3 km, with the driving time of its two roads', () => {
    expect(at(sdd, 'i', 'j').km).toBeCloseTo(11.3, 10);
    expect(at(sdd, 'i', 'j').minutes).toBeCloseTo(roadMinutes(5.2) + roadMinutes(6.1), 10);
    expect(distanceBetween(sdd, 'i', 'j').km).toBe(11.3);
    expect(shortestPath(sdd, 'i', 'j')).toEqual(['i', 'k', 'j']);
  });

  it('is symmetric (two-way roads) with 0 on the diagonal', () => {
    for (const a of sdd.ids)
      for (const b of sdd.ids) {
        expect(at(sdd, a, b)).toEqual(at(sdd, b, a));
        if (a === b) expect(at(sdd, a, b)).toEqual({ km: 0, minutes: 0 });
      }
  });

  it('finds the shortest road over several stopovers', () => {
    const m = buildDistanceMatrix(
      ['a', 'b', 'c', 'd'],
      [road('a', 'b', 3), road('b', 'c', 4), road('c', 'd', 5), road('a', 'd', 20)],
    );
    expect(at(m, 'a', 'd').km).toBe(12);
    expect(shortestPath(m, 'd', 'a')).toEqual(['d', 'c', 'b', 'a']);
  });

  it('flags a point no road reaches (ERR-DATA-02) and gives it no rows', () => {
    const m = buildDistanceMatrix(['a', 'b', 'z'], [road('a', 'b', 3)]);
    expect(m.unreachable).toEqual(['z']);
    expect(shortestPath(m, 'a', 'z')).toEqual([]);
    expect(toDistanceEntries(m).map((r) => `${r.from_point_id}>${r.to_point_id}`)).toEqual([
      'a>b',
      'b>a',
    ]);
  });

  it('ignores roads to unknown points and to the same point, and sorts the IDs', () => {
    const m = buildDistanceMatrix(
      ['b', 'a', 'a'],
      [road('a', 'b', 3), road('a', 'x', 1), road('a', 'a', 2)],
    );
    expect(m.ids).toEqual(['a', 'b']);
    expect(at(m, 'a', 'a')).toEqual({ km: 0, minutes: 0 });
    expect(m.unreachable).toEqual([]);
    expect(shortestPath(m, 'a', 'x')).toEqual([]);
  });
});

describe('the one rounding rule (distanceBetween and toDistanceEntries, TBL-25)', () => {
  const m = buildDistanceMatrix(['a', 'b', 'c'], [road('a', 'b', 0.004), road('b', 'c', 13.337)]);

  it('gives n × (n − 1) rows, km to 2 decimals and whole minutes, both above 0', () => {
    const rows = toDistanceEntries(m);
    expect(rows).toHaveLength(6);
    const ab = rows.find((r) => r.from_point_id === 'a' && r.to_point_id === 'b');
    expect(ab).toEqual({ from_point_id: 'a', to_point_id: 'b', km: 0.01, minutes: 1 });
    const bc = rows.find((r) => r.from_point_id === 'b' && r.to_point_id === 'c');
    expect(bc).toEqual({ from_point_id: 'b', to_point_id: 'c', km: 13.34, minutes: 11 });
  });

  it('rounds distanceBetween exactly like the rows, and gives 0 for the same point', () => {
    for (const r of toDistanceEntries(m))
      expect(distanceBetween(m, r.from_point_id, r.to_point_id)).toEqual({
        km: r.km,
        minutes: r.minutes,
      });
    expect(distanceBetween(m, 'b', 'b')).toEqual({ km: 0, minutes: 0 });
  });

  it('throws for an unknown point and for a point no road reaches (ERR-DATA-02)', () => {
    expect(() => distanceBetween(m, 'a', 'x')).toThrow('Unknown point a or x');
    const split = buildDistanceMatrix(['a', 'b', 'z'], [road('a', 'b', 3)]);
    expect(() => distanceBetween(split, 'a', 'z')).toThrow('No road between a and z (ERR-DATA-02)');
  });
});
