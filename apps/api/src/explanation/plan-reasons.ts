// The sentences of a plan besides its stops (MOD-EXPL, ALG-08; FR-34, FR-38, ERR-DATA-03), filled from codes
// and values. No text is generated. Pure. Routing uses Explanation, never the opposite: this file declares
// the facts its sentences need and imports nothing from routing/.
import {
  displayDay,
  fillTemplate,
  formatLitres,
  formatMessage,
  type PlanNotes,
} from '@venzini/contracts';

/** Why a fuel is off the plan: the shape of the routing engine's reason. */
type UnservedCause =
  | { code: 'no_distance' }
  | { code: 'no_stock'; warehouseId: string | null }
  | { code: 'set_to_zero' }
  | { code: 'short_stock' }
  | { code: 'no_pair'; warehouseId: string }
  | { code: 'capacity'; warehouseId: string; needL: number; maxFreeL: number }
  | { code: 'compartments'; warehouseId: string }
  | { code: 'window'; warehouseId: string }
  | { code: 'depot_close'; warehouseId: string };

/** The texts that need the warehouse only. */
const AT_WAREHOUSE = {
  no_pair: 'TPL-UNS-PAIR',
  compartments: 'TPL-UNS-COMPARTMENTS',
  window: 'TPL-UNS-WINDOW',
  depot_close: 'TPL-UNS-DEPOT',
} as const;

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
    case 'set_to_zero':
      return fillTemplate('TPL-UNS-ZERO', {});
    case 'short_stock':
      return fillTemplate('TPL-UNS-SHORT', {});
    case 'capacity':
      return fillTemplate('TPL-UNS-CAPACITY', {
        need: formatLitres(cause.needL),
        warehouse: cause.warehouseId,
        free: formatLitres(cause.maxFreeL),
      });
    default:
      return fillTemplate(AT_WAREHOUSE[cause.code], { warehouse: cause.warehouseId });
  }
}

/** TPL-UNS-02: a delivery the manager rejected, a full sentence (FR-82). */
export const notDispatchedReason = () => fillTemplate('TPL-UNS-02', {});

/** Why litres set by the manager do not go into the tank: its free space, or null when it has no data. */
export const tankRefusal = (freeL: number | null) =>
  freeL === null
    ? fillTemplate('TPL-UNS-DATA', {})
    : fillTemplate('TPL-UNS-TANK', { free: formatLitres(freeL) });

/** Litres set by the manager that no plan delivers. */
export interface FixedRefusal {
  stationId: string;
  fuelTypeId: string;
  fuel: string;
  litres: number;
  reason: string;
}

/**
 * The {constraint} of ERR-PLAN-03 (FR-59): "ST014 Petrol 95 7,000 L: <reason>". The fuels of a station with the same
 * reason share it.
 */
export function fixedRefusalText(left: readonly FixedRefusal[]): string {
  const groups = new Map<string, FixedRefusal[]>();
  for (const l of left) {
    const key = `${l.stationId}|${l.reason}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  return [...groups.values()]
    .map((g) => {
      const fuels = g.map((l) => `${l.fuel} ${formatLitres(l.litres)}`).join(' and ');
      return `${g[0]!.stationId} ${fuels}: ${g[0]!.reason}`;
    })
    .join('; ');
}

/** The {constraint} of ERR-PLAN-03 for a plan whose day is not one of the 7 forecast days any more. */
export const dayRefusal = (firstDay: string, lastDay: string) =>
  `new plans only cover ${displayDay(firstDay)} to ${displayDay(lastDay)}`;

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

/** "a", "a and b", "a, b and c". */
const listOf = (names: readonly string[], word: 'and' | 'or') =>
  names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} ${word} ${names.at(-1)!}`;

/** ERR-DATA-03 naming everything that is missing for the cost; null when nothing is (SDD 5.9.5). */
export function costNote(missing: PlanNotes['cost_missing']): string | null {
  if (missing.length === 0) return null;
  const names = missing.map((m) =>
    m.what === 'fuel_price' ? 'fuel price' : `consumption of tanker ${m.tanker_id}`,
  );
  return formatMessage('ERR-DATA-03', { missing: listOf(names, 'and') });
}

/** Data without which nothing can be planned: a database that was never filled (docs/known-limits.md). */
export type MissingData =
  'stations' | 'warehouses' | 'tankers' | 'drivers' | 'sales history' | 'unloading times';

/** The {missing} of ERR-PLAN-01 for such a database, all named: "no stations, warehouses or tankers". */
export function missingDataText(missing: readonly MissingData[]): string {
  return `no ${listOf(missing, 'or')}`;
}

/** What a plan misses (FR-39): the shape of the routing engine's preflight codes. */
type MissingForPlan = 'tankers' | 'drivers' | 'pairs' | 'stock' | 'pair_and_stock';

/**
 * The {missing} of ERR-PLAN-01, every missing resource named. A missing stock names the fuel when only one
 * is needed, and the warehouse when there is only one.
 */
export function missingForPlan(
  missing: readonly MissingForPlan[],
  neededFuels: readonly string[],
  warehouseIds: readonly string[],
): string {
  const fuel = neededFuels.length === 1 ? neededFuels[0]! : 'fuel';
  const place = warehouseIds.length === 1 ? warehouseIds[0]! : 'any warehouse';
  const words: Record<MissingForPlan, string> = {
    tankers: 'no tankers',
    drivers: 'no drivers',
    pairs: 'no warehouse with both a tanker and a driver',
    stock: `no ${fuel} stock at ${place}`,
    pair_and_stock: `no warehouse with a tanker, a driver and ${fuel} stock`,
  };
  return missing.map((m) => words[m]).join(' and ');
}
