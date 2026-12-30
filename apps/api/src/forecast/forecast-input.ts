// The ForecastInput of one tank from data already loaded (in bulk for API-19, for one tank for API-10),
// its input_version and its forecast_id (TBL-17, NFR-13). Pure: the loading is in ForecastService.
import { createHash } from 'node:crypto';
import {
  hasShortHistory,
  salesDaysInWindow,
  type LocalEvent,
  TEMPLATE_CATALOG_VERSION,
  type WeatherDay,
} from '@venzini/contracts';
import type { CalendarEntry, SalesDay } from '../data/data.types';
import type { DeliveryDay, ForecastInput, SimilarStationSales } from './engine/forecast-engine';
import { addDays } from './engine/stat/days';

/** An active station with a tank of the fuel. */
export interface FuelTank {
  stationId: string;
  name: string;
  region: string;
  servingWarehouseId: string | null;
  capacityL: number;
  levelL: number | null;
}

/** What the inputs of one fuel are built from, for one reference date. */
export interface FuelData {
  fuel: { id: string; name: string };
  referenceDate: string;
  /** The engine's history: sales from referenceDate − historyDays + 1. */
  historyDays: number;
  /** Every active station with a tank of the fuel, in ID order (the similar stations, FR-83). */
  tanks: readonly FuelTank[];
  /**
   * Sales up to referenceDate, by station: only the stations loaded, which are every tank's station for a
   * bulk load or a short history, and the tank's own station otherwise (ForecastService.loadOne).
   */
  sales: ReadonlyMap<string, readonly SalesDay[]>;
  /** Calendar from the first history day to the last target day, or a few days more (national). */
  calendar: readonly CalendarEntry[];
  /** The 7 target days' weather, by region. */
  weather: ReadonlyMap<string, readonly WeatherDay[]>;
  /** The target days' events, by region. */
  events: ReadonlyMap<string, readonly LocalEvent[]>;
  /** The past days' weather and events the engine asks for, by region (none for the formula). */
  pastWeather: ReadonlyMap<string, readonly WeatherDay[]>;
  pastEvents: ReadonlyMap<string, readonly LocalEvent[]>;
  /** Approved deliveries of the last 28 days, by station. */
  deliveries: ReadonlyMap<string, readonly DeliveryDay[]>;
}

/** The first history day: referenceDate − historyDays + 1. */
export function historyStart(referenceDate: string, historyDays: number): string {
  return addDays(referenceDate, -(historyDays - 1));
}

/** FR-83: fewer than 14 days with sales in the 28 days up to the reference date. */
export function isShortHistory(sales: readonly SalesDay[], referenceDate: string): boolean {
  return hasShortHistory(
    salesDaysInWindow(
      sales.map((s) => s.date),
      referenceDate,
    ),
  );
}

/**
 * The engine input of one tank. The other stations' sales are passed only for a short history (FR-83:
 * the engine reads them only then), so input_version never changes with sales it does not use. Throws
 * when a short history's other stations were not loaded (a caller bug).
 */
export function buildInput(tank: FuelTank, data: FuelData): ForecastInput {
  const ref = data.referenceDate;
  const sales = data.sales.get(tank.stationId) ?? [];
  const short = isShortHistory(sales, ref);
  const similarStations: SimilarStationSales[] = short
    ? data.tanks
        .filter((t) => t.stationId !== tank.stationId)
        .map((t) => {
          const peer = data.sales.get(t.stationId);
          if (!peer) throw new Error(`Sales of ${t.stationId} are needed for ${tank.stationId}`);
          return {
            stationId: t.stationId,
            capacityL: t.capacityL,
            sameRegion: t.region === tank.region,
            sales: peer,
          };
        })
    : [];
  return {
    stationId: tank.stationId,
    fuelTypeId: data.fuel.id,
    referenceDate: ref,
    capacityL: tank.capacityL,
    sales,
    similarStations,
    weather: data.weather.get(tank.region) ?? [],
    events: data.events.get(tank.region) ?? [],
    pastWeather: data.pastWeather.get(tank.region) ?? [],
    pastEvents: data.pastEvents.get(tank.region) ?? [],
    calendar: data.calendar,
    pastDeliveries: data.deliveries.get(tank.stationId) ?? [],
  };
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * TBL-17 input_version: SHA-256 (first 40 hex characters) of exactly what the engine receives, plus the
 * station and fuel names and the template catalogue version, which the stored sentences depend on, and
 * the bound engine's version, because another engine could choose another model for the same input. The
 * same inputs give the same version and reuse the stored row (NFR-13); any change gives a new one.
 */
export function inputVersion(
  input: ForecastInput,
  stationName: string,
  fuelName: string,
  engineVersion: string,
): string {
  const canonical = JSON.stringify({
    engine: engineVersion,
    templates: TEMPLATE_CATALOG_VERSION,
    station: { id: input.stationId, name: stationName },
    fuel: { id: input.fuelTypeId, name: fuelName },
    input,
  });
  return sha256(canonical).slice(0, 40);
}

/**
 * TBL-17 forecast_id: FC-{yyyymmdd}-{station}-{8 hex of the model and input versions}, at most 33
 * characters (station IDs have at most 12). Unique per stored row in practice: the hash part changes
 * with the model, the fuel and every input.
 */
export function forecastId(
  referenceDate: string,
  stationId: string,
  modelVersion: string,
  inputVersionValue: string,
): string {
  const tag = sha256(`${modelVersion}|${inputVersionValue}`).slice(0, 8);
  return `FC-${referenceDate.replaceAll('-', '')}-${stationId}-${tag}`;
}
