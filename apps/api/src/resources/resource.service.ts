import { Injectable } from '@nestjs/common';
import {
  displayDay,
  type Resources,
  type SaveResourcesRequest,
  type SaveResourcesResponse,
} from '@venzini/contracts';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import { isCheckViolation, lockDay } from '../core/prisma/day-lock';
import type { SessionUser } from '../core/security/session-user';
import type { Prisma } from '../generated/prisma/client';
import { ReferenceDataRepository } from '../data/reference-data.repository';
import {
  type ActiveMasters,
  baseOf,
  checkRows,
  hasChange,
  mergeRows,
  openTripWarnings,
} from './resource-save.rules';
import {
  type OpenTripRecord,
  ResourceRepository,
  type ResourceVersionRecord,
} from './resource.repository';

/** One known master record per ID, or a clear error: a version row always points at a master row (FK). */
function byId<T>(rows: T[], id: (row: T) => string): (key: string) => T {
  const map = new Map(rows.map((r) => [id(r), r]));
  return (key) => {
    const row = map.get(key);
    if (!row) throw new Error(`No master record for ${key}`);
    return row;
  };
}

/** BR-30: the day's plan is decided, its resources are read-only (409 ERR-VAL-04). */
function dayDecided(day: string): VenziniError {
  return new VenziniError('ERR-VAL-04', { day: displayDay(day) });
}

/**
 * ResourceService (MOD-RES, SDD 5.2, 5.6.3): the day's tankers, drivers and warehouse stock.
 * P4-T1: API-06 read; P4-T2: API-07 save; P4-T3: the day lock and BR-30 (409 ERR-VAL-04). Availability and stock come from the day's latest version (FR-12); capacity,
 * compartments, names and home warehouses from the master data (FR-07, FR-08), through DATA.
 */
@Injectable()
export class ResourceService {
  constructor(
    private readonly resources: ResourceRepository,
    private readonly reference: ReferenceDataRepository,
    private readonly clock: Clock,
  ) {}

  /**
   * API-07 (SDD 5.6.3, SEQ-07; the day and the body's shape are already checked by the controller):
   * every ID exists and is active, no row twice, at least one value changed (not on the day's first
   * save), and the day not decided (BR-30, 409 ERR-VAL-04); then a full new version (latest + 1) is written in one transaction (NFR-26). Rows left out
   * keep the latest version's values; on the first save they are unavailable and 0 L. WARN-RES-01 for
   * an available tanker with a departed trip of an earlier day never blocks the save (FR-07).
   */
  async save(
    day: string,
    body: SaveResourcesRequest,
    actor: SessionUser,
  ): Promise<SaveResourcesResponse> {
    const masters = await this.activeMasters();
    const { saved, rows } = await this.writeVersion(day, body, actor, masters);
    const available = rows.tankers.filter((t) => t.available).map((t) => t.tanker_id);
    const trips = await this.resources.openTrips(available, day);
    return { ...saved, warnings: openTripWarnings(rows, trips) };
  }

  /**
   * The save transaction (SDD 5.10.3): the day lock first, so the latest version read next is the true
   * latest and a decision of the same day cannot slip in between; then the BR-30 check (409 ERR-VAL-04,
   * nothing written), the row checks and the write. If the database trigger still refuses (a writer
   * that skipped the lock), the refusal is 409 ERR-VAL-04 too; any other database error stays a 500.
   */
  private async writeVersion(
    day: string,
    body: SaveResourcesRequest,
    actor: SessionUser,
    masters: ActiveMasters,
  ) {
    try {
      return await this.resources.transaction(async (tx) => {
        await lockDay(tx, day);
        const latest = await this.resources.latest(day, tx);
        if (latest?.locked) throw dayDecided(day);
        checkRows(body, masters);
        const base = baseOf(latest);
        if (latest && !hasChange(body, base))
          throw new VenziniError('ERR-VAL-02', {
            field: 'Resources',
            rule: 'change at least one value before saving',
          });
        const rows = mergeRows(body, base, masters);
        const saved = await this.resources.createVersion(tx, {
          delivery_day: day,
          version_no: (latest?.version_no ?? 0) + 1,
          saved_by: actor.id,
          saved_at: this.clock.now(),
          ...rows,
        });
        return { saved, rows };
      });
    } catch (error) {
      if (isCheckViolation(error) && (await this.resources.isLocked(day))) throw dayDecided(day);
      throw error;
    }
  }

  /** The active tankers, drivers and warehouses, and every fuel type (TBL-04 has no status). */
  private async activeMasters(): Promise<ActiveMasters> {
    const [tankers, drivers, warehouses, reference] = await Promise.all([
      this.reference.tankers({ status: 'active' }),
      this.reference.drivers({ status: 'active' }),
      this.reference.warehouses({ status: 'active' }),
      this.reference.reference(),
    ]);
    return {
      tankerIds: tankers.map((t) => t.tanker_id),
      driverIds: drivers.map((d) => d.driver_id),
      warehouseIds: warehouses.map((w) => w.warehouse_id),
      fuelTypeIds: reference.fuel_types.map((f) => f.fuel_type_id),
    };
  }

  /**
   * P5-T6 (API-09 KPIs): the day's latest version (FR-12), read only, or null when none was ever saved.
   * RiskModule reads resources through this method alone (docs/sdd-deviations.md, P5-T6); a plan reads
   * them in its own transaction (P6-T5).
   */
  latestVersion(day: string, db?: Prisma.TransactionClient): Promise<ResourceVersionRecord | null> {
    return this.resources.latest(day, db);
  }

  /** The ID of the day's latest version, to tell a plan built on an older one (FR-11, FR-12). */
  latestVersionId(day: string, db: Prisma.TransactionClient): Promise<string | null> {
    return this.resources.latestId(day, db);
  }

  /**
   * BR-30, SEQ-06: the day's plan is decided, so its latest version is locked, in the transaction of the
   * decision, which holds the day lock: a save waits for it and is then refused.
   */
  async closeDay(day: string, tx: Prisma.TransactionClient): Promise<void> {
    const id = await this.resources.latestId(day, tx);
    // A plan is always made from a version of its day.
    if (id === null) throw new Error(`No resources to lock for ${day}`);
    await this.resources.lock(id, tx);
  }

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
