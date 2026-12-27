// Before planning (FR-35, FR-39, BR-20): the tanker-driver pairs, and the critical resources that stop the
// plan with ERR-PLAN-01 naming what is missing. ERR-PLAN-02 (no resources uploaded) is the service's.
import { LITRE_STEP, type Network, type Tanker, wantedL } from './network';
import type { MissingResource } from './routing-types';

export interface Pair {
  tanker: Tanker;
  driverId: string;
}

export interface Pairing {
  /** Per warehouse, its pairs in tanker ID order. */
  pairs: ReadonlyMap<string, readonly Pair[]>;
  /** Available tankers left without a driver (FR-35 alternative flow, "no driver"). */
  unpaired: readonly string[];
}

/**
 * FR-35: in each warehouse, available tankers in ID order are paired with available drivers of the same
 * home warehouse in ID order. A driver drives both trips of their tanker.
 */
export function pairTankers(net: Network): Pairing {
  const pairs = new Map<string, Pair[]>();
  const unpaired: string[] = [];
  for (const w of net.warehouses) {
    const drivers = net.drivers.filter((d) => d.homeWarehouseId === w.warehouseId);
    net.tankers
      .filter((t) => t.homeWarehouseId === w.warehouseId)
      .forEach((tanker, i) => {
        const driver = drivers[i];
        if (driver)
          pairs.set(w.warehouseId, [
            ...(pairs.get(w.warehouseId) ?? []),
            { tanker, driverId: driver.driverId },
          ]);
        else unpaired.push(tanker.tankerId);
      });
  }
  // Tankers of a warehouse that is not in the problem have no driver either.
  const known = new Set(net.warehouses.map((w) => w.warehouseId));
  unpaired.push(...net.tankers.filter((t) => !known.has(t.homeWarehouseId)).map((t) => t.tankerId));
  return { pairs, unpaired: unpaired.toSorted((a, b) => a.localeCompare(b)) };
}

/** The fuels some station with distances asks for. */
function neededFuels(net: Network): Set<string> {
  return new Set(
    net.stations
      .filter((s) => net.hasDistances(s.stationId))
      .flatMap((s) => s.fuels.filter((f) => wantedL(f) > 0).map((f) => f.fuelTypeId)),
  );
}

const hasStock = (net: Network, warehouseId: string, fuels: Set<string>) =>
  [...fuels].some((f) => net.stock(warehouseId, f) >= LITRE_STEP);

/**
 * FR-39, ERR-PLAN-01: no tanker, no driver, no pair, no stock of a needed fuel anywhere, or no warehouse with
 * both a pair and such stock. Each missing resource is named. A warehouse without stock alone does not stop
 * the plan: its stations go to the next warehouse (FR-34) or are listed unserved.
 */
export function missingResources(net: Network, pairing: Pairing): MissingResource[] {
  const missing: MissingResource[] = [];
  if (net.tankers.length === 0) missing.push('tankers');
  if (net.drivers.length === 0) missing.push('drivers');
  if (net.tankers.length > 0 && net.drivers.length > 0 && pairing.pairs.size === 0)
    missing.push('pairs');
  const fuels = neededFuels(net);
  if (fuels.size === 0) return missing; // nothing to deliver: an empty plan (FR-37)
  const stocked = net.warehouses.filter((w) => hasStock(net, w.warehouseId, fuels));
  if (stocked.length === 0) missing.push('stock');
  else if (pairing.pairs.size > 0 && !stocked.some((w) => pairing.pairs.has(w.warehouseId)))
    missing.push('pair_and_stock');
  return missing;
}
