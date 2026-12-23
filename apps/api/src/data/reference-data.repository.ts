import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../core/prisma/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import type {
  CalendarEntry,
  DataUnavailable,
  DriverRecord,
  ParameterResult,
  Reference,
  SalesDay,
  Station,
  StationFilter,
  StationSalesDay,
  TankerRecord,
  TankRecord,
  WarehouseRecord,
} from './data.types';
import { fromDbDate, fromDbTime, toDbDate } from './dates';
import { parameterAt } from './engine/parameter-at';

/** The calendar value stored in external_factor (kind = calendar, SDD 5.5.3). */
const CalendarValue = z.object({ holiday: z.boolean(), name: z.string().min(1) });

/** Reason of the ERR-DATA-01 item for a tank without level, as in the API-09 example (SDD 5.6.4). */
export const NO_TANK_LEVEL = 'No tank level';

/** The station read with its tanks (shared with StationRepository, MOD-ADMIN). */
export const STATION_WITH_TANKS = { tanks: { include: { fuel_type: true } } } as const;
export type StationRow = Prisma.StationGetPayload<{ include: typeof STATION_WITH_TANKS }>;

/** A station row as API-05 and the other modules show it: tanks in fuel display order. */
export function toStation(s: StationRow): Station {
  return {
    station_id: s.station_id,
    name: s.name,
    latitude: s.latitude.toNumber(),
    longitude: s.longitude.toNumber(),
    region: s.region,
    window_open: fromDbTime(s.window_open),
    window_close: fromDbTime(s.window_close),
    serving_warehouse_id: s.serving_warehouse_id,
    status: s.status,
    tanks: [...s.tanks]
      .sort((a, b) => a.fuel_type.display_order - b.fuel_type.display_order)
      .map((t) => ({
        fuel_type_id: t.fuel_type_id,
        capacity_l: t.capacity_l,
        safety_stock_l: t.safety_stock_l,
        current_level_l: t.current_level_l,
      })),
  };
}

/**
 * ReferenceDataRepository (SDD 5.3.1, MOD-DATA): the read side of the tables DataModule owns (SDD 5.2.2),
 * for the other modules. Read-only, except the distance matrix (DistanceMatrixService).
 * Phase 3: stations (API-05, StationService) and reference(); Phase 4: warehouses, tankers, drivers
 * (API-06); Phase 5: tanks, dataUnavailable (ALG-03, API-09), sales history and calendar (ALG-01);
 * Phase 6: tankers and parameters (ALG-04, ALG-05).
 */
@Injectable()
export class ReferenceDataRepository {
  private readonly logger = new Logger(ReferenceDataRepository.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Stations in ID order, each with its tanks in fuel display order. */
  async stations(filter: StationFilter = {}): Promise<Station[]> {
    const rows = await this.prisma.station.findMany({
      where: filter.status ? { status: filter.status } : {},
      include: STATION_WITH_TANKS,
      orderBy: { station_id: 'asc' },
    });
    return rows.map(toStation);
  }

  /** One station, or null when the ID is unknown. */
  async station(stationId: string): Promise<Station | null> {
    const row = await this.prisma.station.findUnique({
      where: { station_id: stationId },
      include: STATION_WITH_TANKS,
    });
    return row ? toStation(row) : null;
  }

  /** Every tank, by station then fuel. */
  async tanks(filter: StationFilter = {}): Promise<TankRecord[]> {
    const rows = await this.prisma.tank.findMany({
      where: filter.status ? { station: { status: filter.status } } : {},
      orderBy: [{ station_id: 'asc' }, { fuel_type_id: 'asc' }],
    });
    return rows.map((t) => ({
      station_id: t.station_id,
      fuel_type_id: t.fuel_type_id,
      capacity_l: t.capacity_l,
      safety_stock_l: t.safety_stock_l,
      current_level_l: t.current_level_l,
      level_updated_at: t.level_updated_at?.toISOString() ?? null,
    }));
  }

  /**
   * Active stations whose data cannot be used: a tank without level (SRS FR-46 exception, ERR-DATA-01).
   * One item per station, as API-09's `data_unavailable` list.
   */
  async dataUnavailable(): Promise<DataUnavailable[]> {
    const tanks = await this.tanks({ status: 'active' });
    const stations = [
      ...new Set(tanks.filter((t) => t.current_level_l === null).map((t) => t.station_id)),
    ];
    return stations.map((station_id) => ({
      station_id,
      code: 'ERR-DATA-01',
      reason: NO_TANK_LEVEL,
    }));
  }

  async warehouses(filter: StationFilter = {}): Promise<WarehouseRecord[]> {
    const rows = await this.prisma.warehouse.findMany({
      where: filter.status ? { status: filter.status } : {},
      orderBy: { warehouse_id: 'asc' },
    });
    return rows.map((w) => ({
      warehouse_id: w.warehouse_id,
      name: w.name,
      latitude: w.latitude.toNumber(),
      longitude: w.longitude.toNumber(),
      status: w.status,
    }));
  }

  async tankers(filter: StationFilter = {}): Promise<TankerRecord[]> {
    const rows = await this.prisma.tanker.findMany({
      where: filter.status ? { status: filter.status } : {},
      include: { compartments: { orderBy: { position: 'asc' } } },
      orderBy: { tanker_id: 'asc' },
    });
    return rows.map((t) => ({
      tanker_id: t.tanker_id,
      capacity_l: t.capacity_l,
      compartments: t.compartments.map((c) => c.size_l),
      consumption_l_per_km: t.consumption_l_per_km.toNumber(),
      home_warehouse_id: t.home_warehouse_id,
      status: t.status,
    }));
  }

  async drivers(filter: StationFilter = {}): Promise<DriverRecord[]> {
    const rows = await this.prisma.driver.findMany({
      where: filter.status ? { status: filter.status } : {},
      orderBy: { driver_id: 'asc' },
    });
    return rows.map((d) => ({
      driver_id: d.driver_id,
      full_name: d.full_name,
      home_warehouse_id: d.home_warehouse_id,
      status: d.status,
    }));
  }

  /**
   * The default reference date: the latest day with sales anywhere in the network (P5-T1, the one place
   * that defines it). API-09, API-10 and API-19 use it when no date is given; day 1 is the next day.
   * Null when there are no sales at all. Replaces the SDD's "today": docs/sdd-deviations.md, P5-T1.
   */
  async latestSalesDate(): Promise<string | null> {
    const { _max } = await this.prisma.salesHistory.aggregate({ _max: { sale_date: true } });
    return _max.sale_date ? fromDbDate(_max.sale_date) : null;
  }

  /** Daily sales of one tank from `from` to `to`, both included, in date order (ALG-01). */
  async salesHistory(
    stationId: string,
    fuelTypeId: string,
    from: string,
    to: string,
  ): Promise<SalesDay[]> {
    const rows = await this.prisma.salesHistory.findMany({
      where: {
        station_id: stationId,
        fuel_type_id: fuelTypeId,
        sale_date: { gte: toDbDate(from), lte: toDbDate(to) },
      },
      orderBy: { sale_date: 'asc' },
    });
    return rows.map((r) => ({ date: fromDbDate(r.sale_date), litres: r.litres_sold }));
  }

  /**
   * Daily sales of one fuel at the given stations from `from` to `to`, both included, by station then date:
   * one query for a whole fuel (API-19 totals, and the similar stations of FR-83).
   */
  async fuelSales(
    fuelTypeId: string,
    stationIds: readonly string[],
    from: string,
    to: string,
  ): Promise<StationSalesDay[]> {
    if (stationIds.length === 0) return [];
    const rows = await this.prisma.salesHistory.findMany({
      where: {
        fuel_type_id: fuelTypeId,
        station_id: { in: [...stationIds] },
        sale_date: { gte: toDbDate(from), lte: toDbDate(to) },
      },
      select: { station_id: true, sale_date: true, litres_sold: true },
      orderBy: [{ station_id: 'asc' }, { sale_date: 'asc' }],
    });
    return rows.map((r) => ({
      station_id: r.station_id,
      date: fromDbDate(r.sale_date),
      litres: r.litres_sold,
    }));
  }

  /** One fuel type with its display name, or null when the ID is unknown. */
  async fuelType(fuelTypeId: string): Promise<{ fuel_type_id: string; name: string } | null> {
    return this.prisma.fuelType.findUnique({
      where: { fuel_type_id: fuelTypeId },
      select: { fuel_type_id: true, name: true },
    });
  }

  /** Daily sales of one fuel at every station of a region: the similar-stations fallback (ALG-01, FR-83). */
  async regionSalesHistory(
    region: string,
    fuelTypeId: string,
    from: string,
    to: string,
  ): Promise<StationSalesDay[]> {
    const rows = await this.prisma.salesHistory.findMany({
      where: {
        fuel_type_id: fuelTypeId,
        sale_date: { gte: toDbDate(from), lte: toDbDate(to) },
        tank: { station: { region } },
      },
      orderBy: [{ station_id: 'asc' }, { sale_date: 'asc' }],
    });
    return rows.map((r) => ({
      station_id: r.station_id,
      date: fromDbDate(r.sale_date),
      litres: r.litres_sold,
    }));
  }

  /**
   * Calendar days (holidays, Ramadan) from `from` to `to`. They are national, stored once per region, so
   * each date is given once. A row whose value does not have the calendar shape is skipped and logged.
   */
  async calendar(from: string, to: string): Promise<CalendarEntry[]> {
    const rows = await this.prisma.externalFactor.findMany({
      where: { kind: 'calendar', factor_date: { gte: toDbDate(from), lte: toDbDate(to) } },
      orderBy: [{ factor_date: 'asc' }, { area: 'asc' }],
    });
    const byDate = new Map<string, CalendarEntry>();
    for (const r of rows) {
      const date = fromDbDate(r.factor_date);
      if (byDate.has(date)) continue;
      const value = CalendarValue.safeParse(r.value);
      if (!value.success) {
        this.logger.warn(`Calendar row of ${date} (${r.area}) has an invalid value; skipped`);
        continue;
      }
      byDate.set(date, { date, ...value.data });
    }
    return [...byDate.values()];
  }

  /** The value of a parameter in force at `at` (TBL-26): the latest valid_from <= at. */
  async parameter(key: string, at: Date): Promise<ParameterResult> {
    const [result] = await this.parameters([key], at);
    return result!;
  }

  /** Several parameters at the same time, in the order asked (e.g. a plan's input versions). */
  async parameters(keys: string[], at: Date): Promise<ParameterResult[]> {
    const rows = await this.prisma.parameter.findMany({
      where: { key: { in: keys }, valid_from: { lte: at } },
    });
    const plain = rows.map((r) => ({
      key: r.key,
      valid_from: r.valid_from,
      value: r.value.toNumber(),
      unit: r.unit,
    }));
    return keys.map((key) => parameterAt(plain, key, at));
  }

  /** Reference lists (API-P1, SDD 5.6.4): fuel types, active warehouses and the station regions. */
  async reference(): Promise<Reference> {
    const [fuelTypes, warehouses, regions] = await Promise.all([
      this.prisma.fuelType.findMany({ orderBy: { display_order: 'asc' } }),
      this.warehouses({ status: 'active' }),
      this.prisma.station.findMany({
        distinct: ['region'],
        select: { region: true },
        orderBy: { region: 'asc' },
      }),
    ]);
    return {
      fuel_types: fuelTypes.map((f) => ({
        fuel_type_id: f.fuel_type_id,
        name: f.name,
        display_order: f.display_order,
      })),
      warehouses: warehouses.map(({ warehouse_id, name, latitude, longitude }) => ({
        warehouse_id,
        name,
        latitude,
        longitude,
      })),
      regions: regions.map((r) => r.region),
    };
  }
}
