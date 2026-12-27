// API-07 save rules (SDD 5.6.3, FR-07 to FR-11): pure functions with no database, so the decision table
// is tested on its own (resource-save.rules.spec.ts). The service runs them inside the save transaction.
import { formatMessage, type ResourceWarning, type SaveResourcesRequest } from '@venzini/contracts';
import { VenziniError } from '../core/errors/venzini-error';
import type { OpenTripRecord, ResourceVersionRecord } from './resource.repository';

/** The active master data a version covers (every ID sorted): tankers, drivers, warehouses, fuels. */
export interface ActiveMasters {
  tankerIds: string[];
  driverIds: string[];
  warehouseIds: string[];
  fuelTypeIds: string[];
}

/** The rows of a new version: one per active tanker, driver and warehouse x fuel type (TBL-12 to 14). */
export interface VersionRows {
  tankers: { tanker_id: string; available: boolean }[];
  drivers: { driver_id: string; available: boolean }[];
  stock: { warehouse_id: string; fuel_type_id: string; stock_l: number }[];
}

/** The values a save starts from: the latest version's, or none on the day's first save. */
export interface SaveBase {
  tankers: Map<string, boolean>;
  drivers: Map<string, boolean>;
  stock: Map<string, number>;
}

const stockKey = (warehouseId: string, fuelTypeId: string) => `${warehouseId}|${fuelTypeId}`;

function rowError(field: string, rule: string, path: string): VenziniError {
  return new VenziniError('ERR-VAL-02', { field, rule }, { field: path });
}

/** Refuses an ID that is unknown or inactive, then an ID already used by an earlier row of its list. */
function checkList<T>(
  rows: readonly T[],
  key: (row: T) => string,
  known: (row: T, i: number) => VenziniError | null,
  duplicate: (i: number) => VenziniError,
): void {
  const seen = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const unknown = known(row, i);
    if (unknown) throw unknown;
    if (seen.has(key(row))) throw duplicate(i);
    seen.add(key(row));
  }
}

/**
 * "Every ID exists and is active" (SDD 5.6.3) and no row twice: 400 ERR-VAL-02 naming the first bad
 * row, in list order (tankers, drivers, stock) and row order.
 */
export function checkRows(body: SaveResourcesRequest, masters: ActiveMasters): void {
  const tankers = new Set(masters.tankerIds);
  const drivers = new Set(masters.driverIds);
  const warehouses = new Set(masters.warehouseIds);
  const fuels = new Set(masters.fuelTypeIds);
  const once = 'must appear only once';

  checkList(
    body.tankers,
    (t) => t.tanker_id,
    (t, i) =>
      tankers.has(t.tanker_id)
        ? null
        : rowError('Tanker ID', 'must be an active tanker', `tankers[${i}].tanker_id`),
    (i) => rowError('Tanker ID', once, `tankers[${i}].tanker_id`),
  );
  checkList(
    body.drivers,
    (d) => d.driver_id,
    (d, i) =>
      drivers.has(d.driver_id)
        ? null
        : rowError('Driver ID', 'must be an active driver', `drivers[${i}].driver_id`),
    (i) => rowError('Driver ID', once, `drivers[${i}].driver_id`),
  );
  checkList(
    body.stock,
    (s) => stockKey(s.warehouse_id, s.fuel_type_id),
    (s, i) => {
      if (!warehouses.has(s.warehouse_id))
        return rowError('Warehouse ID', 'must be an active warehouse', `stock[${i}].warehouse_id`);
      if (!fuels.has(s.fuel_type_id))
        return rowError('Fuel type ID', 'must be a fuel type', `stock[${i}].fuel_type_id`);
      return null;
    },
    (i) => rowError('Warehouse and fuel type', once, `stock[${i}].warehouse_id`),
  );
}

/** The latest version's values; empty on the first save (left-out rows: unavailable, 0 L). */
export function baseOf(latest: ResourceVersionRecord | null): SaveBase {
  return {
    tankers: new Map(latest?.tankers.map((t) => [t.tanker_id, t.available])),
    drivers: new Map(latest?.drivers.map((d) => [d.driver_id, d.available])),
    stock: new Map(latest?.stock.map((s) => [stockKey(s.warehouse_id, s.fuel_type_id), s.stock_l])),
  };
}

/** "At least one value changed" (SDD 5.6.3): some request row differs from the value it replaces. */
export function hasChange(body: SaveResourcesRequest, base: SaveBase): boolean {
  return (
    body.tankers.some((t) => t.available !== (base.tankers.get(t.tanker_id) ?? false)) ||
    body.drivers.some((d) => d.available !== (base.drivers.get(d.driver_id) ?? false)) ||
    body.stock.some(
      (s) => s.stock_l !== (base.stock.get(stockKey(s.warehouse_id, s.fuel_type_id)) ?? 0),
    )
  );
}

/**
 * The full new version (TBL-11: "a full copy of the day's rows"): every active master, with the request's
 * value, else the latest version's, else unavailable / 0 L. Rows of masters made inactive are not copied.
 */
export function mergeRows(
  body: SaveResourcesRequest,
  base: SaveBase,
  masters: ActiveMasters,
): VersionRows {
  const tankers = new Map(base.tankers);
  const drivers = new Map(base.drivers);
  const stock = new Map(base.stock);
  for (const t of body.tankers) tankers.set(t.tanker_id, t.available);
  for (const d of body.drivers) drivers.set(d.driver_id, d.available);
  for (const s of body.stock) stock.set(stockKey(s.warehouse_id, s.fuel_type_id), s.stock_l);

  return {
    tankers: masters.tankerIds.map((id) => ({
      tanker_id: id,
      available: tankers.get(id) ?? false,
    })),
    drivers: masters.driverIds.map((id) => ({
      driver_id: id,
      available: drivers.get(id) ?? false,
    })),
    stock: masters.warehouseIds.flatMap((warehouseId) =>
      masters.fuelTypeIds.map((fuelTypeId) => ({
        warehouse_id: warehouseId,
        fuel_type_id: fuelTypeId,
        stock_l: stock.get(stockKey(warehouseId, fuelTypeId)) ?? 0,
      })),
    ),
  };
}

/**
 * WARN-RES-01 (FR-07): one warning per available tanker with a departed trip of an earlier day (its most
 * recent one, as the repository orders them). A warning never blocks the save.
 */
export function openTripWarnings(
  rows: VersionRows,
  openTrips: readonly OpenTripRecord[],
): ResourceWarning[] {
  const available = new Set(rows.tankers.filter((t) => t.available).map((t) => t.tanker_id));
  const warned = new Set<string>();
  const warnings: ResourceWarning[] = [];
  for (const trip of openTrips) {
    if (!available.has(trip.tanker_id) || warned.has(trip.tanker_id)) continue;
    warned.add(trip.tanker_id);
    warnings.push({
      code: 'WARN-RES-01',
      tanker_id: trip.tanker_id,
      route_id: trip.route_id,
      message: formatMessage('WARN-RES-01', { tanker: trip.tanker_id, trip: trip.route_id }),
    });
  }
  return warnings;
}
