import { Inject, Injectable } from '@nestjs/common';
import {
  displayDay,
  type EventsProvider,
  type Forecast,
  type ForecastTotals,
  formatMessage,
  isUncertain,
  type LocalEvent,
  type WeatherDay,
  type WeatherProvider,
} from '@venzini/contracts';
import { VenziniError } from '../core/errors/venzini-error';
import { EVENTS_PROVIDER, WEATHER_PROVIDER } from '../data/data.module';
import type { SalesDay, Station } from '../data/data.types';
import { ReferenceDataRepository } from '../data/reference-data.repository';
import type { ForecastEngine, ForecastResult } from './engine/forecast-engine';
import { addDays } from './engine/stat/days';
import { NoUsableSalesError } from './engine/stat/sales-series';
import {
  explainForecast,
  sortFactors,
  tankLevelFactor,
} from '../explanation/forecast-explanations';
import {
  buildInput,
  forecastId,
  type FuelData,
  type FuelTank,
  historyStart,
  inputVersion,
  isShortHistory,
} from './forecast-input';
import { totalsGroups, type TotalsMember } from './forecast-totals';
import { type ForecastKey, ForecastRepository, type StoredForecast } from './forecast.repository';
import { FORECAST_ENGINE } from './forecast.tokens';

/** ref_date may go back 364 days from the latest sales date: one year of reference dates (P5-T4). */
export const REF_DATE_MAX_DAYS_BACK = 364;

/**
 * A tank's 7 forecast values in litres (day 1 first) with what a plan notes about them, or forecastL null
 * when they cannot be made (ERR-DATA-01).
 */
export type TankForecast = { stationId: string; fuelTypeId: string } & (
  | {
      forecastL: readonly number[];
      forecastId: string;
      /** Overall confidence in % (BR-27). */
      confidence: number;
      baseline: StoredForecast['baseline'];
    }
  | { forecastL: null }
);

/** A tank whose forecast could not be made: no station has usable sales (ERR-DATA-01). */
interface Unavailable {
  tank: FuelTank;
}

/** A tank with its stored forecast and the own sales it was made from. */
interface Made {
  tank: FuelTank;
  stored: StoredForecast;
  sales: readonly SalesDay[];
}

/** The active stations with a tank of the fuel, in ID order. */
function fuelTanks(stations: readonly Station[], fuelTypeId: string): FuelTank[] {
  return stations.flatMap((s) => {
    const t = s.tanks.find((x) => x.fuel_type_id === fuelTypeId);
    return t
      ? [
          {
            stationId: s.station_id,
            name: s.name,
            region: s.region,
            servingWarehouseId: s.serving_warehouse_id,
            capacityL: t.capacity_l,
            levelL: t.current_level_l,
          },
        ]
      : [];
  });
}

function byStation<T extends { station_id: string }>(rows: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(r.station_id, [...(out.get(r.station_id) ?? []), r]);
  return out;
}

/** The stored row of a forecast key: the same station and input_version. */
const rowOf = (rows: readonly StoredForecast[], key: ForecastKey) =>
  rows.find((s) => s.station_id === key.station_id && s.input_version === key.input_version);

const dataUnavailable = (stationId: string) =>
  new VenziniError('ERR-DATA-01', { station: stationId });

/**
 * ForecastService (MOD-FC, SDD 5.6.4, 5.9.1): API-10 one tank's forecast and API-19 the totals of a fuel.
 * A forecast is made once per input: the inputs are loaded, hashed (input_version), and the stored row of
 * one of the bound engine's versions is reused; otherwise the engine runs, the sentences are filled and the
 * row is inserted (ON CONFLICT DO NOTHING) and read back. The tank level factor and the recent actuals
 * are added on read, never stored.
 */
@Injectable()
export class ForecastService {
  constructor(
    @Inject(FORECAST_ENGINE) private readonly engine: ForecastEngine,
    private readonly reference: ReferenceDataRepository,
    private readonly forecasts: ForecastRepository,
    @Inject(WEATHER_PROVIDER) private readonly weather: WeatherProvider,
    @Inject(EVENTS_PROVIDER) private readonly events: EventsProvider,
  ) {}

  /**
   * API-10. 404 ERR-API-01 for an unknown or inactive station or a fuel it has no tank of; 400 ERR-VAL-02
   * for a reference date after the latest sales date or more than 364 days before it; 422 ERR-DATA-01
   * when no station has usable sales.
   */
  async forecast(query: { station: string; fuel: string; ref_date?: string }): Promise<Forecast> {
    const latest = await this.reference.latestSalesDate();
    const ref = referenceDate(query.ref_date, latest);
    const { tank, fuel } = await this.tankOf(query.station, query.fuel);
    if (ref === null) throw dataUnavailable(tank.stationId);
    const [made] = await this.make(await this.loadOne(tank, fuel, ref), [tank]);
    if (!made || !('stored' in made)) throw dataUnavailable(tank.stationId);
    return toForecast(made, ref === latest);
  }

  /** The active station's tank of the fuel, or 404 ERR-API-01. */
  private async tankOf(
    stationId: string,
    fuelTypeId: string,
  ): Promise<{ tank: FuelTank; fuel: FuelData['fuel'] }> {
    const [station, fuel] = await Promise.all([
      this.reference.station(stationId),
      this.reference.fuelType(fuelTypeId),
    ]);
    const tank =
      station?.status === 'active' && fuel ? fuelTanks([station], fuel.fuel_type_id)[0] : undefined;
    if (!fuel || !tank) throw new VenziniError('ERR-API-01');
    return { tank, fuel: { id: fuel.fuel_type_id, name: fuel.name } };
  }

  /**
   * The inputs of one tank: its own sales first; the other stations of the fuel (in one query) only for
   * a short history (FR-83).
   */
  private async loadOne(tank: FuelTank, fuel: FuelData['fuel'], ref: string): Promise<FuelData> {
    const from = historyStart(ref, this.engine.historyDays);
    const own = await this.reference.salesHistory(tank.stationId, fuel.id, from, ref);
    if (!isShortHistory(own, ref))
      return this.load(fuel, ref, [tank], new Map([[tank.stationId, own]]));
    const stations = await this.reference.stations({ status: 'active' });
    return this.load(fuel, ref, fuelTanks(stations, fuel.id));
  }

  /**
   * API-19 (FR-85): the forecasts of every active station with a tank of the fuel at the latest sales
   * date, loaded and made in bulk, summed per warehouse or for the network. A dispatcher (stationLevel
   * false, D-17) never gets a station ID or value: no null group and an empty `excluded`, with its count.
   */
  async totals(query: {
    level: 'network' | 'warehouse';
    fuel: string;
    warehouse?: string;
    stationLevel: boolean;
  }): Promise<ForecastTotals> {
    if (query.level === 'network' && query.warehouse !== undefined)
      throw new VenziniError(
        'ERR-VAL-02',
        { field: 'Warehouse', rule: 'is only allowed at warehouse level' },
        { field: 'warehouse' },
      );
    const [latest, fuel, warehouses, stations] = await Promise.all([
      this.reference.latestSalesDate(),
      this.reference.fuelType(query.fuel),
      this.reference.warehouses({ status: 'active' }),
      this.reference.stations({ status: 'active' }),
    ]);
    if (!fuel) throw new VenziniError('ERR-API-01');
    if (
      query.warehouse !== undefined &&
      !warehouses.some((w) => w.warehouse_id === query.warehouse)
    )
      throw new VenziniError('ERR-API-01');
    if (latest === null) throw dataUnavailable('the network');

    const results = await this.makeFuel(
      { id: fuel.fuel_type_id, name: fuel.name },
      latest,
      stations,
    );
    const inScope = (t: FuelTank) =>
      query.warehouse === undefined || t.servingWarehouseId === query.warehouse;
    const members: TotalsMember[] = results
      .filter((r): r is Made => 'stored' in r && inScope(r.tank))
      .map((r) => ({
        stationId: r.tank.stationId,
        servingWarehouseId: r.tank.servingWarehouseId,
        overallConfidence: r.stored.overall_confidence,
        daily: r.stored.daily,
      }));
    const excluded = results
      .filter((r) => !('stored' in r) && inScope(r.tank))
      .map((r) => ({
        station_id: r.tank.stationId,
        reason: formatMessage('ERR-DATA-01', { station: r.tank.stationId }),
      }));
    return {
      level: query.level,
      fuel_type_id: fuel.fuel_type_id,
      reference_date: latest,
      groups: totalsGroups(
        { level: query.level, warehouse: query.warehouse, stationLevel: query.stationLevel },
        members,
      ),
      excluded: query.stationLevel ? excluded : [],
      excluded_count: excluded.length,
    };
  }

  /**
   * P5-T6 (API-09, and API-11 since P6-T5): the 7 forecast values of every tank of the given active stations
   * at the default reference date (the latest sales date), loaded and made in bulk per fuel, as API-19 does,
   * so the same stored rows are reused. Only the tanks `wanted` (by default all) are made; the others still count as
   * similar stations (FR-83), so the inputs equal those of API-10 and API-19. forecastL is null when the
   * forecast cannot be made (no usable sales, ERR-DATA-01), for every tank when there are no sales at all.
   */
  async latestForecasts(
    stations: readonly Station[],
    fuels: readonly FuelData['fuel'][],
    wanted: (stationId: string, fuelTypeId: string) => boolean = () => true,
  ): Promise<TankForecast[]> {
    const latest = await this.reference.latestSalesDate();
    const perFuel = await Promise.all(
      fuels.map(async (fuel): Promise<TankForecast[]> => {
        const tanks = fuelTanks(stations, fuel.id).filter((t) => wanted(t.stationId, fuel.id));
        if (latest === null)
          return tanks.map((t) => ({
            stationId: t.stationId,
            fuelTypeId: fuel.id,
            forecastL: null,
          }));
        const results = await this.makeFuel(fuel, latest, stations, tanks);
        return results.map((r): TankForecast => {
          const tank = { stationId: r.tank.stationId, fuelTypeId: fuel.id };
          if (!('stored' in r)) return { ...tank, forecastL: null };
          return {
            ...tank,
            forecastL: r.stored.daily.map((d) => d.litres),
            forecastId: r.stored.forecast_id,
            confidence: r.stored.overall_confidence,
            baseline: r.stored.baseline,
          };
        });
      }),
    );
    return perFuel.flat();
  }

  /**
   * The forecasts of one fuel at `ref` (API-19, API-09): every active station's tank of the fuel is a
   * possible similar station; `made` (by default all of them) are made.
   */
  private async makeFuel(
    fuel: FuelData['fuel'],
    ref: string,
    stations: readonly Station[],
    made?: readonly FuelTank[],
  ): Promise<(Made | Unavailable)[]> {
    const tanks = fuelTanks(stations, fuel.id);
    return this.make(await this.load(fuel, ref, tanks), made ?? tanks);
  }

  /**
   * Everything the inputs of the given tanks need, in bulk: sales (one query, unless given), calendar
   * (one), deliveries (one), weather and events (once per region, the past days in the same query).
   */
  private async load(
    fuel: FuelData['fuel'],
    ref: string,
    tanks: readonly FuelTank[],
    sales?: ReadonlyMap<string, readonly SalesDay[]>,
  ): Promise<FuelData> {
    const historyDays = this.engine.historyDays;
    const from = historyStart(ref, historyDays);
    const factorsFrom = addDays(ref, 1 - this.engine.pastFactorDays);
    const last = addDays(ref, 7);
    const ids = tanks.map((t) => t.stationId);
    const regions = [...new Set(tanks.map((t) => t.region))].sort((a, b) => a.localeCompare(b));
    const [salesRows, calendar, deliveries, weather, events] = await Promise.all([
      sales ? Promise.resolve(null) : this.reference.fuelSales(fuel.id, ids, from, ref),
      this.reference.calendar(from, addDays(last, this.engine.calendarDaysAhead)),
      this.forecasts.deliveries(fuel.id, ids, addDays(ref, -27), ref),
      Promise.all(regions.map((r) => this.weather.daily(r, factorsFrom, last))),
      Promise.all(regions.map((r) => this.events.events(r, factorsFrom, last))),
    ]);
    const byRegion = <T extends WeatherDay | LocalEvent>(
      rows: readonly (readonly T[])[],
      keep: (row: T) => boolean,
    ): ReadonlyMap<string, readonly T[]> =>
      new Map(regions.map((r, i) => [r, rows[i]!.filter(keep)]));
    const salesBy =
      sales ??
      new Map(
        [...byStation(salesRows ?? [])].map(([id, rows]) => [
          id,
          rows.map((r) => ({ date: r.date, litres: r.litres })),
        ]),
      );
    return {
      fuel,
      referenceDate: ref,
      historyDays,
      // Every loaded tank is a possible similar station (FR-83: the other active stations of the fuel).
      tanks,
      sales: new Map(ids.map((id) => [id, salesBy.get(id) ?? []])),
      calendar,
      weather: byRegion(weather, (d) => d.date > ref),
      events: byRegion(events, (d) => d.date > ref),
      pastWeather: byRegion(weather, (d) => d.date <= ref),
      pastEvents: byRegion(events, (d) => d.date <= ref),
      deliveries,
    };
  }

  /**
   * The stored forecast of each tank: reused when stored for the same inputs and model version, else
   * made by the engine and inserted in one statement (ON CONFLICT DO NOTHING), then read back, so two
   * simultaneous requests end with one row and both get it.
   */
  private async make(data: FuelData, tanks: readonly FuelTank[]): Promise<(Made | Unavailable)[]> {
    const { modelVersion, resultVersions } = this.engine;
    const items = tanks.map((tank) => {
      const input = buildInput(tank, data);
      const key: ForecastKey = {
        station_id: tank.stationId,
        fuel_type_id: data.fuel.id,
        reference_date: data.referenceDate,
        input_version: inputVersion(input, tank.name, data.fuel.name, modelVersion),
      };
      return { tank, input, key };
    });
    const stored = await this.forecasts.find(
      items.map((i) => i.key),
      resultVersions,
    );

    const fresh: StoredForecast[] = [];
    const unavailable = new Set<string>();
    for (const item of items) {
      if (rowOf(stored, item.key)) continue;
      let result: ForecastResult;
      try {
        result = await this.engine.forecast(item.input);
      } catch (error) {
        if (!(error instanceof NoUsableSalesError)) throw error;
        unavailable.add(item.tank.stationId);
        continue;
      }
      fresh.push(toStored(item.key, item.tank.stationId, data.fuel.name, result));
    }
    await this.forecasts.insert(fresh);
    // Only the new ones: the daily purge may have removed a row that was read above.
    const all = [...stored, ...(await this.forecasts.find(fresh, resultVersions))];

    return items.map(({ tank, key, input }) => {
      if (unavailable.has(tank.stationId)) return { tank };
      const row = rowOf(all, key);
      if (!row) throw new Error(`Forecast of ${tank.stationId} ${key.fuel_type_id} was not stored`);
      return { tank, stored: row, sales: input.sales };
    });
  }
}

/**
 * The reference date (P5-T4): by default the latest sales date; a date given must be from latest − 364
 * to latest (400 ERR-VAL-02). Null when there are no sales at all.
 */
export function referenceDate(asked: string | undefined, latest: string | null): string | null {
  if (asked === undefined || latest === null) return asked ?? latest;
  const earliest = addDays(latest, -REF_DATE_MAX_DAYS_BACK);
  const refuse = (rule: string) =>
    new VenziniError('ERR-VAL-02', { field: 'Reference date', rule }, { field: 'ref_date' });
  if (asked > latest) throw refuse(`can't be after ${displayDay(latest)}`);
  if (asked < earliest) throw refuse(`can't be before ${displayDay(earliest)}`);
  return asked;
}

/** The row to store: the engine's result with its sentences (catalogue TEMPLATE_CATALOG_VERSION). */
function toStored(
  key: ForecastKey,
  stationId: string,
  fuelName: string,
  result: ForecastResult,
): StoredForecast {
  const text = explainForecast({ stationId, fuelName, result });
  return {
    ...key,
    // The version really used: the formula's or the model's.
    model_version: result.modelVersion,
    forecast_id: forecastId(key.reference_date, stationId, result.modelVersion, key.input_version),
    daily: result.daily.map((d) => ({
      date: d.date,
      litres: d.litres,
      confidence: d.confidence,
      band_low: d.bandLow,
      band_high: d.bandHigh,
    })),
    factors: text.factors,
    overall_confidence: result.overallConfidence,
    baseline: result.baseline,
    baseline_note: text.baselineNote,
    uncertain_reason: text.uncertainReason,
  };
}

/**
 * The API-10 answer: the stored forecast, with the tank level factor only for the default reference date
 * (the level is only known now), factors by |impact|, and the last 7 days of own sales up to the
 * reference date.
 */
function toForecast(made: Made, isDefaultDate: boolean): Forecast {
  const s = made.stored;
  const factors = isDefaultDate
    ? [...s.factors, tankLevelFactor(made.tank.levelL, s.daily, s.station_id)]
    : s.factors;
  const recentFrom = addDays(s.reference_date, -6);
  return {
    forecast_id: s.forecast_id,
    station_id: s.station_id,
    fuel_type_id: s.fuel_type_id,
    reference_date: s.reference_date,
    status: 'ok',
    model_version: s.model_version,
    baseline: s.baseline,
    baseline_note: s.baseline_note,
    daily: s.daily,
    overall_confidence: s.overall_confidence,
    uncertain: isUncertain(s.overall_confidence),
    uncertain_reason: s.uncertain_reason,
    factors: sortFactors(factors),
    recent_actuals: made.sales
      .filter((d) => d.date >= recentFrom && d.date <= s.reference_date)
      .map((d) => ({ date: d.date, litres: d.litres })),
  };
}
