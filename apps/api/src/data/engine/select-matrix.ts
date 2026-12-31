// The answer of IF-DIST for a set of points, from the stored distance_entry rows (SDD 5.6.6). Pure: no
// NestJS or Prisma import (NFR-12).
import { compareText, type DistanceEntryRow, type DistanceMatrix } from '@venzini/contracts';

/**
 * km and minutes for every ordered pair of the requested points. A point without its full set of pairs
 * is left out and listed as missing (ERR-DATA-02): the point with the most missing pairs goes first (ties
 * by ID), until every remaining pair exists. So one station without distances is the only one left out,
 * instead of every station that lacks a pair with it.
 */
export function selectMatrix(
  entries: Iterable<DistanceEntryRow>,
  pointIds: string[],
): DistanceMatrix {
  const points = [...new Set(pointIds)].sort(compareText);
  const byPair = new Map<string, DistanceEntryRow>();
  const wanted = new Set(points);
  for (const e of entries)
    if (wanted.has(e.from_point_id) && wanted.has(e.to_point_id))
      byPair.set(`${e.from_point_id}|${e.to_point_id}`, e);

  const remaining = new Set(points);
  const missing: string[] = [];
  for (let worst = worstPoint(remaining, byPair); worst; worst = worstPoint(remaining, byPair)) {
    remaining.delete(worst);
    missing.push(worst);
  }

  const kept = points.filter((p) => remaining.has(p));
  const pairs = kept.flatMap((from) =>
    kept
      .filter((to) => to !== from)
      .map((to) => {
        const e = byPair.get(`${from}|${to}`)!;
        return { from, to, km: e.km, minutes: e.minutes };
      }),
  );
  return {
    points,
    pairs,
    missing: missing
      .sort(compareText)
      .map((point_id) => ({ point_id, code: 'ERR-DATA-02' as const })),
  };
}

/** Number of pairs, both ways, that point p lacks with the other remaining points. */
function gapsOf(p: string, remaining: Set<string>, byPair: Map<string, unknown>): number {
  let gaps = 0;
  for (const q of remaining)
    if (p !== q) gaps += (byPair.has(`${p}|${q}`) ? 0 : 1) + (byPair.has(`${q}|${p}`) ? 0 : 1);
  return gaps;
}

/** The remaining point with the most missing pairs (ties: lowest ID, as points are sorted); null if none. */
function worstPoint(remaining: Set<string>, byPair: Map<string, unknown>): string | null {
  let worst: { id: string; gaps: number } | null = null;
  for (const p of remaining) {
    const gaps = gapsOf(p, remaining, byPair);
    if (gaps > 0 && (!worst || gaps > worst.gaps)) worst = { id: p, gaps };
  }
  return worst?.id ?? null;
}
