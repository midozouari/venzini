// The sales series ALG-01 forecasts from (SDD 5.9.1, FR-83): the station's own daily sales, or, with a
// short history, the same-weekday sales of similar stations scaled by tank capacity.
import { hasShortHistory, salesDaysInWindow as countSalesDays } from '@venzini/contracts';
import type { SalesDay } from '../../../data/data.types';
import type { ForecastInput, SimilarStationSales } from '../forecast-engine';
import { mean } from './days';

/** Litres sold per day; a day without sales data has no entry. */
export type Series = ReadonlyMap<string, number>;

export function toSeries(sales: readonly SalesDay[]): Series {
  return new Map(sales.map((s) => [s.date, s.litres]));
}

/** Days with sales in the 28 days up to the reference date (FR-83), counted by the shared contracts rule. */
export function salesDaysInWindow(series: Series, referenceDate: string): number {
  return countSalesDays(series.keys(), referenceDate);
}

/** No station with a tank of this fuel has usable sales: no forecast can be made (P5-T4: data unavailable). */
export class NoUsableSalesError extends Error {
  constructor(
    readonly stationId: string,
    readonly fuelTypeId: string,
  ) {
    super(`No station has usable sales to forecast ${stationId} ${fuelTypeId}`);
    this.name = 'NoUsableSalesError';
  }
}

export interface SimilarStationsUsed {
  /** `region` when same-region stations were used; `network` when none of them was usable. */
  scope: 'region' | 'network';
  stationIds: string[];
}

export interface ForecastSeries {
  series: Series;
  baseline: 'own' | 'similar_stations';
  similar: SimilarStationsUsed | null;
}

/**
 * The station's own sales, or with fewer than 14 days of sales in the last 28 (FR-83) the similar
 * stations' series: on each day, the mean over the chosen stations with sales that day of
 * litres × own capacity ÷ their capacity. A similar station is usable when it has no short history itself;
 * same-region stations are chosen first, other stations of the network only when none of those is usable.
 */
export function forecastSeries(input: ForecastInput): ForecastSeries {
  const own = toSeries(input.sales);
  if (!hasShortHistory(salesDaysInWindow(own, input.referenceDate))) {
    return { series: own, baseline: 'own', similar: null };
  }
  const usable = input.similarStations.filter(
    (p) => !hasShortHistory(salesDaysInWindow(toSeries(p.sales), input.referenceDate)),
  );
  const region = usable.filter((p) => p.sameRegion);
  const chosen = region.length > 0 ? region : usable;
  if (chosen.length === 0) throw new NoUsableSalesError(input.stationId, input.fuelTypeId);
  return {
    series: scaledMean(chosen, input.capacityL),
    baseline: 'similar_stations',
    similar: {
      scope: region.length > 0 ? 'region' : 'network',
      stationIds: chosen.map((p) => p.stationId),
    },
  };
}

function scaledMean(stations: readonly SimilarStationSales[], capacityL: number): Series {
  const byDay = new Map<string, number[]>();
  for (const p of stations) {
    for (const s of p.sales) {
      const values = byDay.get(s.date) ?? [];
      values.push((s.litres * capacityL) / p.capacityL);
      byDay.set(s.date, values);
    }
  }
  return new Map([...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => [d, mean(v)]));
}
