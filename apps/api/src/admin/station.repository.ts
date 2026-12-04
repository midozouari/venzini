import { Injectable } from '@nestjs/common';
import type { CreateStationRequest, Station, TankInput } from '@venzini/contracts';
import { PrismaService } from '../core/prisma/prisma.service';
import { toDbTime } from '../data/dates';
import { STATION_WITH_TANKS, toStation } from '../data/reference-data.repository';
import { Prisma } from '../generated/prisma/client';

/** The station fields API-05 can change (TBL-06); tanks are changed one by one (TBL-07). */
export interface StationFieldChanges {
  name?: string;
  latitude?: number;
  longitude?: number;
  region?: string;
  window_open?: string;
  window_close?: string;
  status?: Station['status'];
}

/**
 * Key of the transaction-level advisory lock that serialises station changes (SDD 6.1.3: raw SQL only for
 * advisory locks, with bound parameters). Each change rebuilds the whole distance matrix from the
 * stations it reads, so two changes at once would otherwise each rebuild from a view without the other.
 */
const STATION_CHANGE_LOCK = 4_604_002;

/** True when the error is the station primary key (TBL-06): a duplicate station ID. */
export function isDuplicateStation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function fieldData(fields: StationFieldChanges): Prisma.StationUpdateInput {
  const { window_open, window_close, ...rest } = fields;
  return {
    ...rest,
    ...(window_open !== undefined ? { window_open: toDbTime(window_open) } : {}),
    ...(window_close !== undefined ? { window_close: toDbTime(window_close) } : {}),
  };
}

/** TBL-06 station and TBL-07 tank (owner DATA, written by ADMIN through StationService, SDD 5.2). */
@Injectable()
export class StationRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** One page by station ID, optionally of one status, and the total of that filter. */
  async list(
    status: Station['status'] | undefined,
    page: number,
    pageSize: number,
  ): Promise<{ items: Station[]; total: number }> {
    const where = status ? { status } : {};
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.station.findMany({
        where,
        include: STATION_WITH_TANKS,
        orderBy: { station_id: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.station.count({ where }),
    ]);
    return { items: rows.map(toStation), total };
  }

  /**
   * Runs `work` in one transaction that first takes the station-change lock, so the reads inside it see
   * every change committed before and none made at the same time.
   */
  async inChangeTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${STATION_CHANGE_LOCK}::bigint)`;
      return work(tx);
    });
  }

  async find(id: string, tx: Prisma.TransactionClient): Promise<Station | null> {
    const row = await tx.station.findUnique({
      where: { station_id: id },
      include: STATION_WITH_TANKS,
    });
    return row ? toStation(row) : null;
  }

  /** The fuel type IDs that exist (TBL-04: the list is data, not code, NFR-04). */
  async fuelTypeIds(tx: Prisma.TransactionClient): Promise<Set<string>> {
    const rows = await tx.fuelType.findMany({ select: { fuel_type_id: true } });
    return new Set(rows.map((r) => r.fuel_type_id));
  }

  /** A new active station with its tanks. Throws a Prisma P2002 error for a duplicate station ID. */
  async create(body: CreateStationRequest, now: Date, tx: Prisma.TransactionClient): Promise<void> {
    await tx.station.create({
      data: {
        station_id: body.station_id,
        name: body.name,
        latitude: body.latitude,
        longitude: body.longitude,
        region: body.region,
        window_open: toDbTime(body.window_open),
        window_close: toDbTime(body.window_close),
        status: 'active',
        // v1 runs on sample data only: a station entered by hand is simulated data too.
        source: 'simulated',
      },
    });
    // In order on purpose: one transaction (one connection) runs its statements one at a time anyway.
    for (const tank of body.tanks) await this.upsertTank(body.station_id, tank, now, tx);
  }

  async updateFields(
    id: string,
    fields: StationFieldChanges,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (Object.keys(fields).length === 0) return;
    await tx.station.update({ where: { station_id: id }, data: fieldData(fields) });
  }

  /** Adds or updates one tank; the level time is set only when the level is written. */
  async upsertTank(
    stationId: string,
    tank: TankInput,
    now: Date,
    tx: Prisma.TransactionClient,
    levelChanged = true,
  ): Promise<void> {
    const values = {
      capacity_l: tank.capacity_l,
      safety_stock_l: tank.safety_stock_l,
      current_level_l: tank.current_level_l,
      ...(levelChanged ? { level_updated_at: now } : {}),
    };
    await tx.tank.upsert({
      where: {
        station_id_fuel_type_id: { station_id: stationId, fuel_type_id: tank.fuel_type_id },
      },
      create: { station_id: stationId, fuel_type_id: tank.fuel_type_id, ...values },
      update: values,
    });
  }
}
