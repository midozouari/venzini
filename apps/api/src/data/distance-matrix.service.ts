import { Injectable } from '@nestjs/common';
import { PrismaService } from '../core/prisma/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import {
  buildDistanceMatrix,
  type DistanceEntryRow,
  type RoadPoint,
  toDistanceEntries,
} from './engine/distance-matrix';
import { type RoadNetwork, roadsFor } from './engine/road-network';
import baseNetwork from './simulated/road-network.json';

export interface RebuildResult {
  /** distance_entry rows written (506 for the 23 sample points). */
  rows: number;
  /** Points that no road reaches: they get no rows and are left out of plans (ERR-DATA-02). */
  unreachable: string[];
}

/**
 * The distance matrix of ALG-09 (SDD 5.6.6, 5.9.9). The distance_entry rows (loaded by the seed, written
 * by rebuild) are read once and kept in memory; rebuild() computes them again from the simulated road
 * network when a station is added or moved (Phase 3: StationService), and clears the cache.
 * The cache lives in this process: v1 runs one API instance (SDD 5.10).
 */
@Injectable()
export class DistanceMatrixService {
  private cache: Promise<DistanceEntryRow[]> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** Every distance_entry row, read from the database on first use only. */
  entries(): Promise<DistanceEntryRow[]> {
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
   * ALG-09 again for all stations and warehouses (any status) as they are now: replaces every
   * distance_entry row. Without `tx` it runs in its own transaction and clears the cache after the
   * commit. With `tx` it joins the caller's transaction (e.g. a station create), and the caller must call
   * invalidate() once that transaction has committed.
   */
  async rebuild(tx?: Prisma.TransactionClient): Promise<RebuildResult> {
    if (!tx) {
      const result = await this.prisma.$transaction((own) => this.rebuild(own));
      this.invalidate();
      return result;
    }
    const [stations, warehouses] = await Promise.all([
      tx.station.findMany({ select: { station_id: true, latitude: true, longitude: true } }),
      tx.warehouse.findMany({ select: { warehouse_id: true, latitude: true, longitude: true } }),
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
    const matrix = buildDistanceMatrix(
      points.map((p) => p.id),
      roadsFor(baseNetwork as RoadNetwork, points),
    );
    const rows = toDistanceEntries(matrix);
    await tx.distanceEntry.deleteMany({});
    await tx.distanceEntry.createMany({
      data: rows.map((r) => ({ ...r, source: 'simulated' as const })),
    });
    this.invalidate();
    return { rows: rows.length, unreachable: matrix.unreachable };
  }

  private async load(): Promise<DistanceEntryRow[]> {
    const rows = await this.prisma.distanceEntry.findMany();
    return rows.map((r) => ({
      from_point_id: r.from_point_id,
      to_point_id: r.to_point_id,
      km: r.km.toNumber(),
      minutes: r.minutes,
    }));
  }
}
