import { Injectable } from '@nestjs/common';
import type { Resources } from '@venzini/contracts';
import { VenziniError } from '../core/errors/venzini-error';
import { ReferenceDataRepository } from '../data/reference-data.repository';
import { type OpenTripRecord, ResourceRepository } from './resource.repository';

/** One known master record per ID, or a clear error: a version row always points at a master row (FK). */
function byId<T>(rows: T[], id: (row: T) => string): (key: string) => T {
  const map = new Map(rows.map((r) => [id(r), r]));
  return (key) => {
    const row = map.get(key);
    if (!row) throw new Error(`No master record for ${key}`);
    return row;
  };
}

/**
 * ResourceService (MOD-RES, SDD 5.2, 5.6.3): the day's tankers, drivers and warehouse stock.
 * P4-T1: API-06 read. Availability and stock come from the day's latest version (FR-12); capacity,
 * compartments, names and home warehouses from the master data (FR-07, FR-08), through DATA.
 */
@Injectable()
export class ResourceService {
  constructor(
    private readonly resources: ResourceRepository,
    private readonly reference: ReferenceDataRepository,
  ) {}

  /**
   * API-06 (the day is already checked by the controller with the contract's LocalDate): the latest
   * version of the day with "last updated by" (FR-13); 404 ERR-API-01 when no
   * resources were ever saved for it (the UI shows "No resources uploaded for this day").
   */
  async get(day: string): Promise<Resources> {
    const version = await this.resources.latest(day);
    if (!version) throw new VenziniError('ERR-API-01');

    const [tankers, drivers, openTrips] = await Promise.all([
      this.reference.tankers(),
      this.reference.drivers(),
      this.resources.openTrips(
        version.tankers.map((t) => t.tanker_id),
        day,
      ),
    ]);
    const tanker = byId(tankers, (t) => t.tanker_id);
    const driver = byId(drivers, (d) => d.driver_id);
    const openTrip = new Map<string, OpenTripRecord>();
    for (const trip of openTrips)
      if (!openTrip.has(trip.tanker_id)) openTrip.set(trip.tanker_id, trip);

    return {
      delivery_day: version.delivery_day,
      resource_version_id: version.resource_version_id,
      version_no: version.version_no,
      locked: version.locked,
      updated_by: version.saved_by,
      updated_at: version.saved_at,
      tankers: [...version.tankers]
        .sort((a, b) => a.tanker_id.localeCompare(b.tanker_id))
        .map((row) => {
          const master = tanker(row.tanker_id);
          const trip = openTrip.get(row.tanker_id);
          return {
            tanker_id: row.tanker_id,
            capacity_l: master.capacity_l,
            compartments: master.compartments,
            home_warehouse_id: master.home_warehouse_id,
            available: row.available,
            open_trip: trip ? { route_id: trip.route_id, delivery_day: trip.delivery_day } : null,
          };
        }),
      drivers: [...version.drivers]
        .sort((a, b) => a.driver_id.localeCompare(b.driver_id))
        .map((row) => {
          const master = driver(row.driver_id);
          return {
            driver_id: row.driver_id,
            full_name: master.full_name,
            home_warehouse_id: master.home_warehouse_id,
            available: row.available,
          };
        }),
      stock: [...version.stock]
        .sort(
          (a, b) =>
            a.warehouse_id.localeCompare(b.warehouse_id) ||
            a.fuel_display_order - b.fuel_display_order,
        )
        .map((s) => ({
          warehouse_id: s.warehouse_id,
          fuel_type_id: s.fuel_type_id,
          stock_l: s.stock_l,
        })),
    };
  }
}
