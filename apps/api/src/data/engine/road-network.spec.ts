// The simulated road network for stations that are new, moved or gone (P2-T7 midpoint rule).
import { describe, expect, it } from 'vitest';
import baseNetwork from '../simulated/road-network.json';
import {
  compareText,
  buildDistanceMatrix,
  haversineKm,
  type RoadPoint,
  roadMinutes,
} from '@venzini/contracts';
import { NEW_ROAD_WINDING, type RoadNetwork, roadsFor } from './road-network';

const base = baseNetwork as RoadNetwork;
const key = (r: { a: string; b: string }) => `${r.a}|${r.b}`;

describe('the generated road network (simulated/road-network.json)', () => {
  it('has the 23 sample points, joined into one network', () => {
    expect(base.points).toHaveLength(23);
    const m = buildDistanceMatrix(
      base.points.map((p) => p.id),
      base.roads,
    );
    expect(m.unreachable).toEqual([]);
  });
});

describe('roadsFor', () => {
  it('keeps exactly the base roads when no point changed', () => {
    expect(roadsFor(base, base.points)).toEqual(base.roads);
  });

  it('links a new station to its 3 nearest points with the midpoint winding factor 1.275', () => {
    const fresh: RoadPoint = { id: 'ST021', lat: 36.95, lon: 10.4 };
    const roads = roadsFor(base, [...base.points, fresh]);
    const added = roads.filter((r) => r.a === 'ST021' || r.b === 'ST021');
    const nearest = [...base.points]
      .sort((p, q) => haversineKm(fresh, p) - haversineKm(fresh, q))
      .slice(0, 3);
    expect(added.map((r) => (r.a === 'ST021' ? r.b : r.a)).sort(compareText)).toEqual(
      nearest.map((p) => p.id).sort(compareText),
    );
    for (const r of added) {
      const other = base.points.find((p) => p.id === (r.a === 'ST021' ? r.b : r.a))!;
      const km = Math.round(haversineKm(fresh, other) * NEW_ROAD_WINDING * 100) / 100;
      expect(r).toEqual({ a: r.a, b: r.b, km, minutes: roadMinutes(km) });
    }
    expect(roads.length).toBe(base.roads.length + 3);
  });

  it('replaces the roads of a moved station and keeps the others', () => {
    const moved = base.points.map((p) => (p.id === 'ST005' ? { ...p, lat: p.lat + 0.05 } : p));
    const roads = roadsFor(base, moved);
    const touches = (r: { a: string; b: string }) => r.a === 'ST005' || r.b === 'ST005';
    expect(roads.filter((r) => !touches(r)).map(key)).toEqual(
      base.roads.filter((r) => !touches(r)).map(key),
    );
    const newRoads = roads.filter(touches);
    expect(newRoads).toHaveLength(3);
    const old = new Map(base.roads.filter(touches).map((r) => [key(r), r.km]));
    expect(newRoads.every((r) => old.get(key(r)) !== r.km)).toBe(true);
  });

  it('treats a change below the 6th decimal as the same place', () => {
    const same = base.points.map((p) => (p.id === 'ST005' ? { ...p, lat: p.lat + 1e-9 } : p));
    expect(roadsFor(base, same)).toEqual(base.roads);
  });

  it('drops a point that no longer exists, with its roads', () => {
    const roads = roadsFor(
      base,
      base.points.filter((p) => p.id !== 'ST009'),
    );
    expect(roads.some((r) => r.a === 'ST009' || r.b === 'ST009')).toBe(false);
  });
});
