// BR-17 (SRS FR-06, FR-34): each station is served by its closest warehouse by road. Pure: no NestJS or
// Prisma import (NFR-12).
import type { DistanceEntryRow } from '@venzini/contracts';

/**
 * The closest warehouse of each station, by road km from the warehouse to the station; ties go to the
 * lower warehouse ID (the rule of the sample data, packages/sample-data). A station that no warehouse
 * reaches gets null (it has no distances: ERR-DATA-02 in plans).
 */
export function servingWarehouses(
  entries: readonly DistanceEntryRow[],
  warehouseIds: readonly string[],
  stationIds: readonly string[],
): Map<string, string | null> {
  const warehouses = new Set(warehouseIds);
  const best = new Map<string, { id: string; km: number }>();
  for (const e of entries) {
    if (!warehouses.has(e.from_point_id)) continue;
    const current = best.get(e.to_point_id);
    if (!current || e.km < current.km || (e.km === current.km && e.from_point_id < current.id)) {
      best.set(e.to_point_id, { id: e.from_point_id, km: e.km });
    }
  }
  return new Map(stationIds.map((s) => [s, best.get(s)?.id ?? null]));
}
