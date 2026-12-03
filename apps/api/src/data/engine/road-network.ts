// The simulated road network behind IF-DIST (SDD 5.6.6, 5.9.9): the generated base network
// (simulated/road-network.json) adapted to the stations and warehouses as they are now. Pure: no NestJS
// or Prisma import (NFR-12).
import { haversineKm, type Road, type RoadPoint, roadMinutes } from '@venzini/contracts';

export interface RoadNetwork {
  points: RoadPoint[];
  roads: Road[];
}

/**
 * Winding factor of the roads of a new or moved station: the midpoint of the generator's 1.15-1.40
 * (decided in P2-T7, documented in docs/sample-data-rules.md), so no random number is needed.
 */
export const NEW_ROAD_WINDING = 1.275;
/** A new or moved station is linked to its 3 nearest points, like every point of the generator. */
export const NEW_ROAD_NEIGHBOURS = 3;

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Coordinates are stored as numeric(9,6), so they are compared at 6 decimals. */
const samePlace = (a: RoadPoint, b: RoadPoint) =>
  Math.round(a.lat * 1e6) === Math.round(b.lat * 1e6) &&
  Math.round(a.lon * 1e6) === Math.round(b.lon * 1e6);

/**
 * The roads for the current points:
 * - a point of the base network at the same place keeps its roads;
 * - a point that is new, or moved, loses its base roads and gets roads to its 3 nearest points
 *   (straight line × 1.275, driving time by Equation 39), nearest first, ties by ID;
 * - points of the base network that no longer exist are dropped with their roads.
 */
export function roadsFor(base: RoadNetwork, current: RoadPoint[]): Road[] {
  const baseById = new Map(base.points.map((p) => [p.id, p]));
  const points = [...current].sort((p, q) => (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
  const kept = new Set(
    points
      .filter((p) => {
        const b = baseById.get(p.id);
        return b !== undefined && samePlace(b, p);
      })
      .map((p) => p.id),
  );

  const roads = base.roads.filter((r) => kept.has(r.a) && kept.has(r.b));
  const pairs = new Set(roads.map((r) => `${r.a}|${r.b}`));

  for (const p of points.filter((x) => !kept.has(x.id))) {
    const nearest = points
      .filter((q) => q.id !== p.id)
      .map((q) => ({ q, d: haversineKm(p, q) }))
      .sort((x, y) => x.d - y.d || (x.q.id < y.q.id ? -1 : 1))
      .slice(0, NEW_ROAD_NEIGHBOURS);
    for (const { q, d } of nearest) {
      const [a, b] = p.id < q.id ? [p.id, q.id] : [q.id, p.id];
      if (pairs.has(`${a}|${b}`)) continue;
      pairs.add(`${a}|${b}`);
      const km = Math.max(0.01, round2(d * NEW_ROAD_WINDING));
      roads.push({ a, b, km, minutes: roadMinutes(km) });
    }
  }
  return roads;
}
