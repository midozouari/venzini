// ALG-09 Distance matrix (Floyd-Warshall), SDD 5.9.9. A pure engine: no NestJS or Prisma import, so it
// can be tested alone and replaced (NFR-12). The sample-data generator has its own copy for the seed; an
// API test proves both give the same 506 distance_entry rows.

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
  /** Point IDs in code-unit order (the generator's order, so sums are added in the same order). */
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

const round2 = (n: number) => Math.round(n * 100) / 100;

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
 * Roads to unknown points are ignored.
 */
export function buildDistanceMatrix(pointIds: string[], roads: Road[]): DistanceMatrixResult {
  const ids = [...new Set(pointIds)].sort();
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
 * Every reachable ordered pair i ≠ j as a distance_entry row (506 for 23 points), rounded exactly as the
 * seed does: km to 2 decimals, whole minutes, at least 0.01 km and 1 minute (TBL-25 CHECK > 0).
 * Unreachable pairs get no row, so the provider reports them as missing (ERR-DATA-02).
 */
export function toDistanceEntries(m: DistanceMatrixResult): DistanceEntryRow[] {
  const rows: DistanceEntryRow[] = [];
  m.ids.forEach((from, i) =>
    m.ids.forEach((to, j) => {
      const km = m.km[i]![j]!;
      if (i === j || !Number.isFinite(km)) return;
      rows.push({
        from_point_id: from,
        to_point_id: to,
        km: Math.max(0.01, round2(km)),
        minutes: Math.max(1, Math.round(m.minutes[i]![j]!)),
      });
    }),
  );
  return rows;
}
