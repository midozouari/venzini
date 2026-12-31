// ALG-09 Distance matrix (Floyd-Warshall), SDD 5.9.9: the one implementation, shared by the API
// (MOD-DATA, IF-DIST) and the sample-data generator (MVP fixtures and the database seed).
// SDD deviation (P2-T10): Appendix B and ADR-02 place engines in apps/api/src/<module>/engine/. ALG-09
// lives here because contracts is the only package both sides can import (the API depends on
// sample-data for its seed, and the API image leaves sample-data out). See docs/sdd-deviations.md.
// Pure: no NestJS, Prisma or Node import (NFR-12). Covered by the engine coverage gate (80% lines).
import { compareText, round2 } from './format';

export interface RoadPoint {
  id: string;
  lat: number;
  lon: number;
}

/** A two-way road between two points, with its length (km) and driving time (minutes). */
export interface Road {
  a: string;
  b: string;
  km: number;
  minutes: number;
}

export interface DistanceMatrixResult {
  /** Point IDs in code-unit order, so sums are always added in the same order. */
  ids: string[];
  km: number[][];
  minutes: number[][];
  /** First step of the shortest path from i to j (index), null when j cannot be reached. */
  next: (number | null)[][];
  /** Points outside the main road network (ERR-DATA-02). */
  unreachable: string[];
}

/** A distance_entry row (TBL-25): km with 2 decimals and whole minutes, both greater than 0. */
export interface DistanceEntryRow {
  from_point_id: string;
  to_point_id: string;
  km: number;
  minutes: number;
}

/** Straight-line distance in km (haversine, Earth radius 6371 km). */
export function haversineKm(a: RoadPoint, b: RoadPoint): number {
  const R = 6371;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Equation (39): 50 km/h for roads up to 12 km, 70 km/h for longer roads. */
export function roadSpeedKmh(km: number): number {
  return km <= 12 ? 50 : 70;
}

/** Driving time of one road in minutes, Equation (39). */
export function roadMinutes(km: number): number {
  return (60 * km) / roadSpeedKmh(km);
}

/**
 * buildDistanceMatrix(V, E) of SDD 5.9.9: Equation (40) to start, every road both ways, then every
 * point as a stopover (relaxation, Equation 41), keeping the driving time of the path (Equation 42).
 * Roads to unknown points and roads from a point to itself are ignored.
 */
export function buildDistanceMatrix(pointIds: string[], roads: Road[]): DistanceMatrixResult {
  const ids = [...new Set(pointIds)].sort(compareText);
  const n = ids.length;
  const index = new Map(ids.map((id, i) => [id, i]));
  const km = ids.map((_, i) => ids.map((__, j) => (i === j ? 0 : Infinity)));
  const minutes = ids.map((_, i) => ids.map((__, j) => (i === j ? 0 : Infinity)));
  const next: (number | null)[][] = ids.map((_, i) => ids.map((__, j) => (i === j ? j : null)));

  for (const r of roads) {
    const i = index.get(r.a);
    const j = index.get(r.b);
    if (i === undefined || j === undefined || i === j) continue;
    for (const [x, y] of [
      [i, j],
      [j, i],
    ] as const) {
      km[x]![y] = r.km;
      minutes[x]![y] = r.minutes;
      next[x]![y] = y;
    }
  }

  for (let k = 0; k < n; k++) relaxThrough(k, km, minutes, next);
  return { ids, km, minutes, next, unreachable: unreachablePoints(ids, km) };
}

/** Equation (41) for one stopover k: every pair i → j that is shorter through k takes that road. */
function relaxThrough(
  k: number,
  km: number[][],
  minutes: number[][],
  next: (number | null)[][],
): void {
  const n = km.length;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const via = km[i]![k]! + km[k]![j]!;
      if (via < km[i]![j]!) {
        km[i]![j] = via;
        minutes[i]![j] = minutes[i]![k]! + minutes[k]![j]!;
        next[i]![j] = next[i]![k]!;
      }
    }
}

/**
 * The main network is the largest group of points joined by roads (ties: the group holding the lowest
 * ID); every point outside it is unreachable.
 */
function unreachablePoints(ids: string[], km: number[][]): string[] {
  let main: number[] = [];
  for (let i = 0; i < ids.length; i++) {
    const group = ids.flatMap((_, j) => (Number.isFinite(km[i]![j]!) ? [j] : []));
    if (group.length > main.length) main = group;
  }
  const inMain = new Set(main);
  return ids.filter((_, i) => !inMain.has(i));
}

/**
 * The one rounding rule of ALG-09 results: the same point is 0 km and 0 minutes; two different points
 * get km to 2 decimals (at least 0.01) and whole minutes (at least 1), as TBL-25 requires (CHECK > 0).
 */
function rounded(km: number, minutes: number, samePoint: boolean): { km: number; minutes: number } {
  if (samePoint) return { km: 0, minutes: 0 };
  return { km: Math.max(0.01, round2(km)), minutes: Math.max(1, Math.round(minutes)) };
}

/** Rounded km and minutes between two points; throws for an unknown point or no road (ERR-DATA-02). */
export function distanceBetween(
  m: DistanceMatrixResult,
  from: string,
  to: string,
): { km: number; minutes: number } {
  const i = m.ids.indexOf(from);
  const j = m.ids.indexOf(to);
  if (i < 0 || j < 0) throw new Error(`Unknown point ${from} or ${to}`);
  const km = m.km[i]![j]!;
  if (!Number.isFinite(km)) throw new Error(`No road between ${from} and ${to} (ERR-DATA-02)`);
  return rounded(km, m.minutes[i]![j]!, i === j);
}

/** The points of the shortest road from one point to another, both included; [] when none. */
export function shortestPath(m: DistanceMatrixResult, from: string, to: string): string[] {
  let i = m.ids.indexOf(from);
  const j = m.ids.indexOf(to);
  if (i < 0 || j < 0 || m.next[i]?.[j] == null) return [];
  const path = [from];
  while (i !== j) {
    i = m.next[i]![j]!;
    path.push(m.ids[i]!);
  }
  return path;
}

/**
 * Every reachable ordered pair i ≠ j as a distance_entry row (506 for the 23 sample points), with the
 * rounding rule above. Unreachable pairs get no row, so the provider reports them as missing
 * (ERR-DATA-02).
 */
export function toDistanceEntries(m: DistanceMatrixResult): DistanceEntryRow[] {
  const rows: DistanceEntryRow[] = [];
  m.ids.forEach((from, i) =>
    m.ids.forEach((to, j) => {
      const km = m.km[i]![j]!;
      if (i === j || !Number.isFinite(km)) return;
      rows.push({ from_point_id: from, to_point_id: to, ...rounded(km, m.minutes[i]![j]!, false) });
    }),
  );
  return rows;
}
