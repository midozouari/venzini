import { Injectable } from '@nestjs/common';
import type { TripStatus } from '@venzini/contracts';
import { PrismaService } from '../core/prisma/prisma.service';
import { fromDbDate } from '../data/dates';
import type { Prisma } from '../generated/prisma/client';
import type { TripChange, TripRecord } from './trip.rules';

interface TripRow {
  route_id: string;
  plan_id: string;
  delivery_day: Date;
  plan_status: string;
  approved_stops: number;
  trip_no: number;
  tanker_id: string;
  driver_id: string;
  driver_name: string;
  home_warehouse_id: string;
  est_departure: Date;
  est_return: Date;
  actual_departure: Date | null;
  actual_return: Date | null;
  trip_status: TripStatus;
  time_gap_min: number | null;
  cancel_reason: string | null;
}

/**
 * TripRepository (MOD-RES, SDD 5.4): the trip columns of route (TBL-19), which Resources reads and writes
 * with plain queries, so RoutingModule never becomes a dependency. Every other route column stays as the
 * plan wrote it; the decided-plan trigger (P2-T4) refuses any change outside the trip columns.
 */
@Injectable()
export class TripRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Runs `work` in one transaction: the trip row stays locked from the read to the write. */
  transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }

  /**
   * The trip with its plan's day and status and its number of approved stops, its route row locked
   * (FOR UPDATE OF r) until the transaction ends: two requests on the same trip run one after the other,
   * so a cancel and a departure sent together can never both pass the state check. Only this row is
   * locked, never the day (API-08 does not take the day lock). Null for an unknown route ID.
   */
  async lockTrip(tx: Prisma.TransactionClient, routeId: string): Promise<TripRecord | null> {
    const rows = await tx.$queryRaw<TripRow[]>`
      SELECT r.route_id, r.plan_id, p.delivery_day, p.status::text AS plan_status,
             (SELECT count(*)::int FROM stop s
               WHERE s.route_id = r.route_id AND s.decision_status = 'approved') AS approved_stops,
             r.trip_no::int AS trip_no, r.tanker_id, r.driver_id, d.full_name AS driver_name,
             t.home_warehouse_id, r.est_departure, r.est_return, r.actual_departure, r.actual_return,
             r.trip_status::text AS trip_status, r.time_gap_min, r.cancel_reason
        FROM route r
        JOIN plan p ON p.plan_id = r.plan_id
        JOIN driver d ON d.driver_id = r.driver_id
        JOIN tanker t ON t.tanker_id = r.tanker_id
       WHERE r.route_id = ${routeId}
         FOR UPDATE OF r`;
    const row = rows[0];
    return row ? { ...row, delivery_day: fromDbDate(row.delivery_day) } : null;
  }

  /** Writes the trip columns, who recorded them and when (FR-79: "store with user and timestamp"). */
  async updateTrip(
    tx: Prisma.TransactionClient,
    routeId: string,
    change: TripChange & { trip_updated_by: string; trip_updated_at: Date },
  ): Promise<void> {
    await tx.route.update({
      where: { route_id: routeId },
      data: change,
      select: { route_id: true },
    });
  }
}
