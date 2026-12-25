// The sentences of a plan besides its stops (MOD-EXPL, ALG-08; FR-34, FR-38, ERR-DATA-03), filled from codes
// and values. No text is generated. Pure. Routing uses Explanation, never the opposite: this file declares
// the facts its sentences need and imports nothing from routing/.
import { fillTemplate, formatLitres, formatMessage, type PlanNotes } from '@venzini/contracts';

/** Why a fuel is off the plan: the shape of the routing engine's reason. */
export type UnservedCause =
  | { code: 'no_distance' }
  | { code: 'no_stock'; warehouseId: string | null }
  | { code: 'no_pair'; warehouseId: string }
  | { code: 'capacity'; warehouseId: string; needL: number; maxFreeL: number }
  | { code: 'compartments'; warehouseId: string }
  | { code: 'window'; warehouseId: string }
  | { code: 'depot_close'; warehouseId: string };

/**
 * The {reason} of TPL-UNS-01 (FR-38), only that part: the web puts it into the full sentence. The litres of
 * `capacity` are those of the whole delivery, so its text names no fuel.
 */
export function unservedReason(cause: UnservedCause, fuelName: string): string {
  switch (cause.code) {
    case 'no_distance':
      return fillTemplate('TPL-UNS-DISTANCE', {});
    case 'no_stock':
      return cause.warehouseId === null
        ? fillTemplate('TPL-UNS-STOCK-ALL', { fuel: fuelName })
        : fillTemplate('TPL-UNS-STOCK', { fuel: fuelName, warehouse: cause.warehouseId });
    case 'no_pair':
      return fillTemplate('TPL-UNS-PAIR', { warehouse: cause.warehouseId });
    case 'capacity':
      return fillTemplate('TPL-UNS-CAPACITY', {
        need: formatLitres(cause.needL),
        warehouse: cause.warehouseId,
        free: formatLitres(cause.maxFreeL),
      });
    case 'compartments':
      return fillTemplate('TPL-UNS-COMPARTMENTS', { warehouse: cause.warehouseId });
    case 'window':
      return fillTemplate('TPL-UNS-WINDOW', { warehouse: cause.warehouseId });
    case 'depot_close':
      return fillTemplate('TPL-UNS-DEPOT', { warehouse: cause.warehouseId });
  }
}

/** TPL-FB-01: why another warehouse than the closest one serves this fuel (FR-34). */
export function warehouseFallbackReason(
  fallback: PlanNotes['warehouse_fallbacks'][number],
  fuelName: string,
): string {
  return fillTemplate('TPL-FB-01', {
    station: fallback.station_id,
    fuel: fuelName,
    warehouse: fallback.warehouse_id,
    nearest: fallback.nearest_warehouse_id,
  });
}

/** ERR-DATA-03 naming everything that is missing for the cost; null when nothing is (SDD 5.9.5). */
export function costNote(missing: PlanNotes['cost_missing']): string | null {
  if (missing.length === 0) return null;
  const names = missing.map((m) =>
    m.what === 'fuel_price' ? 'fuel price' : `consumption of tanker ${m.tanker_id}`,
  );
  const last = names.at(-1)!;
  return formatMessage('ERR-DATA-03', {
    missing: names.length === 1 ? last : `${names.slice(0, -1).join(', ')} and ${last}`,
  });
}
