import { Injectable } from '@nestjs/common';
import { type ForecastDay, Factor } from '@venzini/contracts';
import { z } from 'zod';
import { PrismaService } from '../core/prisma/prisma.service';
import { fromDbDate, toDbDate } from '../data/dates';
import type { DeliveryDay } from './engine/forecast-engine';

/** One stored forecast (TBL-17), as the API reads and writes it. */
export interface StoredForecast {
  forecast_id: string;
  station_id: string;
  fuel_type_id: string;
  reference_date: string;
  model_version: string;
  input_version: string;
  daily: z.infer<typeof ForecastDay>[];
  /** The engine's factors with their sentences; the tank level factor is never stored. */
  factors: z.infer<typeof Factor>[];
  overall_confidence: number;
  baseline: 'own' | 'similar_stations';
  baseline_note: string | null;
  uncertain_reason: string | null;
}

/**
 * What a stored forecast is searched by: its unique key (TBL-17) without the model version, which is only
 * known once the engine has chosen. One input gives one row, because the bound engine is in input_version.
 */
export interface ForecastKey {
  station_id: string;
  fuel_type_id: string;
  reference_date: string;
  input_version: string;
}

const StoredDaily = z.array(
  z.object({
    date: z.string(),
    litres: z.number(),
    confidence: z.number(),
    band_low: z.number(),
    band_high: z.number(),
  }),
);
const StoredFactors = z.array(Factor);

const sameKey = (a: ForecastKey, b: ForecastKey) =>
  a.station_id === b.station_id &&
  a.fuel_type_id === b.fuel_type_id &&
  a.reference_date === b.reference_date &&
  a.input_version === b.input_version;

/**
 * ForecastRepository (MOD-FC, TBL-17): the stored forecasts, read by their unique key and inserted with
 * ON CONFLICT DO NOTHING, so two identical requests at the same time store one row and both succeed. The
 * runtime role may only SELECT and INSERT here (migration 20261223090000). Also the approved deliveries
 * of past plans (previous orders, FR-19), read with a plain query so RoutingModule never becomes a
 * dependency (SDD 5.4).
 */
@Injectable()
export class ForecastRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The stored rows of the given keys made by one of `modelVersions` (each at most once). */
  async find(
    keys: readonly ForecastKey[],
    modelVersions: readonly string[],
  ): Promise<StoredForecast[]> {
    if (keys.length === 0) return [];
    const rows = await this.prisma.forecast.findMany({
      where: {
        station_id: { in: [...new Set(keys.map((k) => k.station_id))] },
        fuel_type_id: { in: [...new Set(keys.map((k) => k.fuel_type_id))] },
        reference_date: { in: [...new Set(keys.map((k) => k.reference_date))].map(toDbDate) },
        model_version: { in: [...modelVersions] },
        input_version: { in: [...new Set(keys.map((k) => k.input_version))] },
      },
    });
    return rows
      .map((r): StoredForecast => ({
        forecast_id: r.forecast_id,
        station_id: r.station_id,
        fuel_type_id: r.fuel_type_id,
        reference_date: fromDbDate(r.reference_date),
        model_version: r.model_version,
        input_version: r.input_version,
        daily: StoredDaily.parse(r.daily_values),
        factors: StoredFactors.parse(r.factors),
        overall_confidence: r.overall_confidence,
        baseline: r.baseline,
        baseline_note: r.baseline_note,
        uncertain_reason: r.uncertain_reason,
      }))
      .filter((r) => keys.some((k) => sameKey(k, r)));
  }

  /** Inserts the rows in one statement; a row whose key (or ID) is already stored is skipped. */
  async insert(rows: readonly StoredForecast[]): Promise<void> {
    if (rows.length === 0) return;
    await this.prisma.forecast.createMany({
      data: rows.map((r) => ({
        forecast_id: r.forecast_id,
        station_id: r.station_id,
        fuel_type_id: r.fuel_type_id,
        reference_date: toDbDate(r.reference_date),
        model_version: r.model_version,
        input_version: r.input_version,
        daily_values: r.daily,
        factors: r.factors,
        overall_confidence: r.overall_confidence,
        baseline: r.baseline,
        baseline_note: r.baseline_note,
        uncertain_reason: r.uncertain_reason,
      })),
      skipDuplicates: true,
    });
  }

  /**
   * Litres delivered per station and day for one fuel from `from` to `to`: the final quantities of
   * approved stops of decided plans whose trip was not cancelled (D-28).
   */
  async deliveries(
    fuelTypeId: string,
    stationIds: readonly string[],
    from: string,
    to: string,
  ): Promise<Map<string, DeliveryDay[]>> {
    const out = new Map<string, DeliveryDay[]>();
    if (stationIds.length === 0) return out;
    const rows = await this.prisma.stopQuantity.findMany({
      where: {
        fuel_type_id: fuelTypeId,
        stop: {
          station_id: { in: [...stationIds] },
          decision_status: 'approved',
          route: { trip_status: { not: 'cancelled' } },
          plan: {
            status: 'decided',
            delivery_day: { gte: toDbDate(from), lte: toDbDate(to) },
          },
        },
      },
      select: {
        final_l: true,
        stop: { select: { station_id: true, plan: { select: { delivery_day: true } } } },
      },
    });
    const byDay = new Map<string, Map<string, number>>();
    for (const r of rows) {
      const station = r.stop.station_id;
      const day = fromDbDate(r.stop.plan.delivery_day);
      const days = byDay.get(station) ?? new Map<string, number>();
      days.set(day, (days.get(day) ?? 0) + r.final_l);
      byDay.set(station, days);
    }
    for (const [station, days] of byDay)
      out.set(
        station,
        [...days]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, litres]) => ({ date, litres })),
      );
    return out;
  }
}
