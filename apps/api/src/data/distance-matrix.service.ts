import { Injectable } from '@nestjs/common';
import { PrismaService } from '../core/prisma/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import {
  buildDistanceMatrix,
  compareText,
  type DistanceEntryRow,
  type RoadPoint,
  toDistanceEntries,
} from '@venzini/contracts';
import { type RoadNetwork, roadsFor } from './engine/road-network';
import { servingWarehouses } from './engine/serving-warehouse';
import baseNetwork from './simulated/road-network.json';

interface ServingChange {
  station_id: string;
  before: string | null;
  after: string | null;
}

export interface RebuildResult {
  /** distance_entry rows written (506 for the 23 sample points, all active). */
  rows: number;
  /** Active points that no road reaches: they get no rows and are left out of plans (ERR-DATA-02). */
  unreachable: string[];
  /** Active stations whose serving warehouse (BR-17) changed with this rebuild, by station ID. */
  serving: ServingChange[];
}

/**
 * The distance matrix of ALG-09 (SDD 5.6.6, 5.9.9). The distance_entry rows (loaded by the seed, written
 * by rebuild) are read once and kept in memory; rebuild() computes them again from the simulated road
 * network when a station is added, moved or (de)activated (StationService, API-05), and keeps each
 * station's serving warehouse (BR-17) in step with them. The cache lives in this process: v1 runs one
 * API instance (SDD 5.10).
 */
@Injectable()
export class DistanceMatrixService {
  private cache: Promise<DistanceEntryRow[]> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Every distance_entry row, read from the database on first use only. With `tx` the rows of that
   * transaction are read and the cache is left alone, so a plan sees the distances of its own snapshot.
   */
  entries(tx?: Prisma.TransactionClient): Promise<DistanceEntryRow[]> {
    if (tx) return this.load(tx);
    if (!this.cache) {
      const loading = this.load();
      this.cache = loading;
      // A failed read is not kept: the next call tries again.
      loading.catch(() => {
        if (this.cache === loading) this.cache = null;
      });
    }
    return this.cache;
  }

  /** Forgets the cached matrix; the next read loads the rows again. */
  invalidate(): void {
    this.cache = null;
  }

  /**
   * ALG-09 again for the stations and warehouses as they are now, then BR-17 for every active station:
   * - every point, whatever its status, stays in the road graph (a closed station's roads still exist),
   *   so (de)activating a station never changes the distance between two other points;
   * - distance_entry rows are written only between active points (P3-T7, docs/sdd-deviations.md), so an
   *   inactive station has no distances and reactivating it brings the same rows back;
   * - the serving warehouse of each active station is the closest active warehouse by road; an inactive
   *   station keeps its stored one.
   * Without `tx` it runs in its own transaction and clears the cache after the commit. With `tx` it
   * joins the caller's transaction (a station change) and does NOT touch the cache: the caller must call
   * invalidate() once that transaction has committed, so no reader caches rows that may roll back.
   */
  async rebuild(tx?: Prisma.TransactionClient): Promise<RebuildResult> {
    if (!tx) {
      const result = await this.prisma.$transaction((own) => this.rebuild(own));
      this.invalidate();
      return result;
    }
    const [stations, warehouses] = await Promise.all([
      tx.station.findMany({
        select: {
          station_id: true,
          latitude: true,
          longitude: true,
          status: true,
          serving_warehouse_id: true,
        },
      }),
      tx.warehouse.findMany({
        select: { warehouse_id: true, latitude: true, longitude: true, status: true },
      }),
    ]);
    const points: RoadPoint[] = [
      ...warehouses.map((w) => ({
        id: w.warehouse_id,
        lat: w.latitude.toNumber(),
        lon: w.longitude.toNumber(),
      })),
      ...stations.map((s) => ({
        id: s.station_id,
        lat: s.latitude.toNumber(),
        lon: s.longitude.toNumber(),
      })),
    ];
    const active = new Set([
      ...warehouses.filter((w) => w.status === 'active').map((w) => w.warehouse_id),
      ...stations.filter((s) => s.status === 'active').map((s) => s.station_id),
    ]);
    const matrix = buildDistanceMatrix(
      points.map((p) => p.id),
      roadsFor(baseNetwork as RoadNetwork, points),
    );
    const rows = toDistanceEntries(matrix).filter(
      (r) => active.has(r.from_point_id) && active.has(r.to_point_id),
    );
    await tx.distanceEntry.deleteMany({});
    await tx.distanceEntry.createMany({
      data: rows.map((r) => ({ ...r, source: 'simulated' as const })),
    });
    const serving = await this.updateServing(tx, rows, warehouses, stations, active);
    return {
      rows: rows.length,
      unreachable: matrix.unreachable.filter((id) => active.has(id)),
      serving,
    };
  }

  /** BR-17 for every active station; writes and returns only the ones that changed. */
  private async updateServing(
    tx: Prisma.TransactionClient,
    rows: DistanceEntryRow[],
    warehouses: { warehouse_id: string; status: string }[],
    stations: { station_id: string; status: string; serving_warehouse_id: string | null }[],
    active: Set<string>,
  ): Promise<ServingChange[]> {
    const activeStations = stations.filter((s) => active.has(s.station_id));
    const closest = servingWarehouses(
      rows,
      warehouses.filter((w) => active.has(w.warehouse_id)).map((w) => w.warehouse_id),
      activeStations.map((s) => s.station_id),
    );
    const changes = activeStations
      .map((s) => ({
        station_id: s.station_id,
        before: s.serving_warehouse_id,
        after: closest.get(s.station_id) ?? null,
      }))
      .filter((c) => c.before !== c.after)
      .sort((a, b) => compareText(a.station_id, b.station_id));
    // In order on purpose: one transaction (one connection) runs its statements one at a time anyway.
    for (const c of changes) {
      await tx.station.update({
        where: { station_id: c.station_id },
        data: { serving_warehouse_id: c.after },
      });
    }
    return changes;
  }

  private async load(db: Prisma.TransactionClient = this.prisma): Promise<DistanceEntryRow[]> {
    const rows = await db.distanceEntry.findMany();
    return rows.map((r) => ({
      from_point_id: r.from_point_id,
      to_point_id: r.to_point_id,
      km: r.km.toNumber(),
      minutes: r.minutes,
    }));
  }
}
