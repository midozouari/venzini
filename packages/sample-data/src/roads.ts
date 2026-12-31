// The simulated road network of the sample data (SDD 5.9.9): seeded roads between the points. The
// distance matrix itself (ALG-09, Floyd-Warshall, Equation 39 driving times and the rounding rule) is the
// one implementation shared with the API, in @venzini/contracts (road-distance.ts).
import { haversineKm, type Road, type RoadPoint, roadMinutes, round2 } from '@venzini/contracts';
import type { Rng } from './prng';

export type Point = RoadPoint;

/**
 * Simulated roads: each point is linked to its 3 nearest neighbours; a road is longer than the
 * straight line by a seeded winding factor (1.15–1.40). Extra roads join any separate parts.
 */
export function buildRoads(points: Point[], rng: Rng, neighbours = 3): Road[] {
  const pairs = new Map<string, Road>();
  const addRoad = (a: Point, b: Point) => {
    const [x, y] = a.id < b.id ? [a, b] : [b, a];
    const key = `${x.id}|${y.id}`;
    if (pairs.has(key)) return;
    const km = round2(haversineKm(x, y) * rng.uniform(1.15, 1.4));
    pairs.set(key, { a: x.id, b: y.id, km, minutes: roadMinutes(km) });
  };

  const sorted = [...points].sort((p, q) => p.id.localeCompare(q.id));
  for (const p of sorted) {
    const nearest = sorted
      .filter((q) => q.id !== p.id)
      .sort((q1, q2) => haversineKm(p, q1) - haversineKm(p, q2) || q1.id.localeCompare(q2.id))
      .slice(0, neighbours);
    for (const q of nearest) addRoad(p, q);
  }

  // Join separate parts of the network with their closest pair of points.
  for (;;) {
    const [first, ...others] = components(sorted, [...pairs.values()]);
    if (!first || others.length === 0) break;
    addRoad(...closestPair(first, others.flat()));
  }

  return [...pairs.values()].sort((r, s) => (r.a + r.b).localeCompare(s.a + s.b));
}

function closestPair(from: Point[], to: Point[]): [Point, Point] {
  let best: [Point, Point] = [from[0]!, to[0]!];
  for (const p of from)
    for (const q of to) if (haversineKm(p, q) < haversineKm(...best)) best = [p, q];
  return best;
}

function components(points: Point[], roads: Road[]): Point[][] {
  const parent = new Map(points.map((p) => [p.id, p.id]));
  const find = (id: string): string => {
    const up = parent.get(id) ?? id;
    if (up === id) return id;
    const root = find(up);
    parent.set(id, root);
    return root;
  };
  for (const r of roads) parent.set(find(r.a), find(r.b));
  const groups = new Map<string, Point[]>();
  for (const p of points) {
    const root = find(p.id);
    groups.set(root, [...(groups.get(root) ?? []), p]);
  }
  return [...groups.values()];
}
