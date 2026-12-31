import { Injectable } from '@nestjs/common';
import { isDayLocked } from '../core/prisma/day-lock';
import { PrismaService } from '../core/prisma/prisma.service';
import { fromDbDate, toDbDate } from '../data/dates';
import type { Prisma } from '../generated/prisma/client';

/** The latest resource version of a day (TBL-11) with its rows (TBL-12 to TBL-14). */
export interface ResourceVersionRecord {
  resource_version_id: string;
  delivery_day: string;
  version_no: number;
  locked: boolean;
  saved_by: { id: string; full_name: string };
  saved_at: string;
  tankers: { tanker_id: string; available: boolean }[];
  drivers: { driver_id: string; available: boolean }[];
  stock: {
    warehouse_id: string;
    fuel_type_id: string;
    fuel_display_order: number;
    stock_l: number;
  }[];
}

/** The rows of a new version: one per active tanker, driver and warehouse x fuel type (TBL-12 to 14). */
export interface VersionRows {
  tankers: { tanker_id: string; available: boolean }[];
  drivers: { driver_id: string; available: boolean }[];
  stock: { warehouse_id: string; fuel_type_id: string; stock_l: number }[];
}

/** A new version to write (API-07): its number, who saved it and when, and the full set of rows. */
interface NewVersion extends VersionRows {
  delivery_day: string;
  version_no: number;
  saved_by: string;
  saved_at: Date;
}

/** A trip that has departed and not returned (WARN-RES-01). */
export interface OpenTripRecord {
  tanker_id: string;
  route_id: string;
  delivery_day: string;
}

/**
 * ResourceRepository (MOD-RES, SDD 5.2): the resource tables RES owns (TBL-11 to TBL-14), and a plain
 * read of the trip columns of route (SDD 5.4: Resources reads routes without importing RoutingModule).
 */
@Injectable()
export class ResourceRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Runs `work` in one transaction (NFR-26: a version is written whole or not at all). */
  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  /**
   * The day's current version (highest version_no, FR-12), or null when none was ever saved.
   * The version and its three row lists are read one query after another: an `include` of several
   * relations makes Prisma send them in parallel, which a transaction's single connection must not get
   * (pg: "client is already executing a query").
   */
  async latest(
    day: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ResourceVersionRecord | null> {
    const row = await db.resourceVersion.findFirst({
      where: { delivery_day: toDbDate(day) },
      orderBy: { version_no: 'desc' },
      include: { saved_by_user: { select: { id: true, full_name: true } } },
    });
    if (!row) return null;
    const of = { resource_version_id: row.resource_version_id };
    const tankers = await db.tankerAvailability.findMany({
      where: of,
      select: { tanker_id: true, available: true },
    });
    const drivers = await db.driverAvailability.findMany({
      where: of,
      select: { driver_id: true, available: true },
    });
    const stock = await db.warehouseStock.findMany({
      where: of,
      select: {
        warehouse_id: true,
        fuel_type_id: true,
        stock_l: true,
        fuel_type: { select: { display_order: true } },
      },
    });
    return {
      resource_version_id: row.resource_version_id,
      delivery_day: fromDbDate(row.delivery_day),
      version_no: row.version_no,
      locked: row.locked,
      saved_by: row.saved_by_user,
      saved_at: row.saved_at.toISOString(),
      tankers,
      drivers,
      stock: stock.map((s) => ({
        warehouse_id: s.warehouse_id,
        fuel_type_id: s.fuel_type_id,
        fuel_display_order: s.fuel_type.display_order,
        stock_l: s.stock_l,
      })),
    };
  }

  /** The ID of the day's current version alone. */
  async latestId(day: string, db: Prisma.TransactionClient): Promise<string | null> {
    const row = await db.resourceVersion.findFirst({
      where: { delivery_day: toDbDate(day) },
      orderBy: { version_no: 'desc' },
      select: { resource_version_id: true },
    });
    return row?.resource_version_id ?? null;
  }

  /** BR-30: locks a version. The database then refuses any change of the day's resources. */
  async lock(resource_version_id: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.resourceVersion.updateMany({ where: { resource_version_id }, data: { locked: true } });
  }

  /** BR-30, asked of the database after a refused write (outside the rolled-back transaction). */
  isLocked(day: string): Promise<boolean> {
    return isDayLocked(this.prisma, day);
  }

  /**
   * Writes one resource_version row (its ID from the database sequence, e.g. RV-0193) and all its tanker,
   * driver and stock rows. Run inside `transaction`: if any row is refused (CHECK, FK), nothing is kept.
   */
  async createVersion(
    tx: Prisma.TransactionClient,
    version: NewVersion,
  ): Promise<{ resource_version_id: string; version_no: number }> {
    return tx.resourceVersion.create({
      data: {
        delivery_day: toDbDate(version.delivery_day),
        version_no: version.version_no,
        saved_by: version.saved_by,
        saved_at: version.saved_at,
        tanker_availability: { createMany: { data: version.tankers } },
        driver_availability: { createMany: { data: version.drivers } },
        warehouse_stock: { createMany: { data: version.stock } },
      },
      select: { resource_version_id: true, version_no: true },
    });
  }

  /**
   * Departed, not returned trips of these tankers from days before `day` (the day's own trips do not
   * count: once they depart, the day is decided and its resources are locked). Uses the partial index on
   * trip_status = 'departed'.
   */
  async openTrips(tankerIds: string[], day: string): Promise<OpenTripRecord[]> {
    if (tankerIds.length === 0) return [];
    const rows = await this.prisma.route.findMany({
      where: {
        trip_status: 'departed',
        tanker_id: { in: tankerIds },
        plan: { delivery_day: { lt: toDbDate(day) } },
      },
      select: { tanker_id: true, route_id: true, plan: { select: { delivery_day: true } } },
      orderBy: [{ plan: { delivery_day: 'desc' } }, { route_id: 'asc' }],
    });
    return rows.map((r) => ({
      tanker_id: r.tanker_id,
      route_id: r.route_id,
      delivery_day: fromDbDate(r.plan.delivery_day),
    }));
  }
}
