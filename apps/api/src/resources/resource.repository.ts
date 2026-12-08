import { Injectable } from '@nestjs/common';
import { PrismaService } from '../core/prisma/prisma.service';
import { fromDbDate, toDbDate } from '../data/dates';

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

  /** The day's current version (highest version_no, FR-12), or null when none was ever saved. */
  async latest(day: string): Promise<ResourceVersionRecord | null> {
    const row = await this.prisma.resourceVersion.findFirst({
      where: { delivery_day: toDbDate(day) },
      orderBy: { version_no: 'desc' },
      include: {
        saved_by_user: { select: { id: true, full_name: true } },
        tanker_availability: { select: { tanker_id: true, available: true } },
        driver_availability: { select: { driver_id: true, available: true } },
        warehouse_stock: {
          select: {
            warehouse_id: true,
            fuel_type_id: true,
            stock_l: true,
            fuel_type: { select: { display_order: true } },
          },
        },
      },
    });
    if (!row) return null;
    return {
      resource_version_id: row.resource_version_id,
      delivery_day: fromDbDate(row.delivery_day),
      version_no: row.version_no,
      locked: row.locked,
      saved_by: row.saved_by_user,
      saved_at: row.saved_at.toISOString(),
      tankers: row.tanker_availability,
      drivers: row.driver_availability,
      stock: row.warehouse_stock.map((s) => ({
        warehouse_id: s.warehouse_id,
        fuel_type_id: s.fuel_type_id,
        fuel_display_order: s.fuel_type.display_order,
        stock_l: s.stock_l,
      })),
    };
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
