// The ForecastInput of the sample data as the API makes it (P9-T5, QA-P5-02): the production buildInput,
// deliveries included, on the seed's tables. test/api/forecast-input-parity.e2e-spec.ts proves that it is
// equal, field by field, to what ForecastService loads from PostgreSQL.
import type { WeatherDay } from '@venzini/contracts';
import type { ForecastEngine, ForecastInput } from '../../src/forecast/engine/forecast-engine';
import { addDays } from '../../src/data/dates';
import { daysEndingOn } from '../../src/forecast/engine/stat/days';
import {
  buildInput,
  type FuelData,
  type FuelTank,
  historyStart,
} from '../../src/forecast/forecast-input';
import type { SampleData } from '../backtest/forecast-backtest';

const key = (a: string, b: string) => `${a}|${b}`;
const between = <T extends { date: string }>(rows: readonly T[] = [], from: string, to: string) =>
  rows.filter((r) => r.date >= from && r.date <= to);

type Needs = Pick<ForecastEngine, 'historyDays' | 'pastFactorDays' | 'calendarDaysAhead'>;

/** Everything of one fuel up to `ref`, as ForecastService.load. */
function fuelData(data: SampleData, fuel: string, ref: string, needs: Needs): FuelData {
  const from = historyStart(ref, needs.historyDays);
  const last = addDays(ref, 7);
  const tanks = data.stations
    .filter((s) => data.capacity.has(key(s.id, fuel)))
    .map((s): FuelTank => ({
      stationId: s.id,
      name: s.id,
      region: s.region,
      servingWarehouseId: null,
      capacityL: data.capacity.get(key(s.id, fuel))!,
      levelL: null,
    }))
    .sort((a, b) => a.stationId.localeCompare(b.stationId));
  const regions = [...new Set(tanks.map((t) => t.region))];
  const weatherOf = (region: string, days: readonly string[]) =>
    days.map((date): WeatherDay => {
      const w = data.weather.get(key(region, date));
      return w
        ? { date, available: true, temp_c: w.temp_c, condition: w.condition }
        : { date, available: false, code: 'ERR-AI-02', input: 'weather' };
    });
  const perRegion = <T>(rows: (region: string) => readonly T[]) =>
    new Map(regions.map((r) => [r, rows(r)]));
  const perStation = <T>(rows: (tank: string) => readonly T[]) =>
    new Map(tanks.map((t) => [t.stationId, rows(key(t.stationId, fuel))]));
  return {
    fuel: { id: fuel, name: fuel },
    referenceDate: ref,
    historyDays: needs.historyDays,
    tanks,
    sales: perStation((k) => between(data.sales.get(k), from, ref)),
    // The calendar is national: the same days in each region.
    calendar: between(
      [...data.calendar.values()][0],
      from,
      addDays(last, needs.calendarDaysAhead),
    ).sort((a, b) => a.date.localeCompare(b.date)),
    weather: perRegion((r) => weatherOf(r, daysEndingOn(last, 7))),
    events: perRegion((r) => between(data.events.get(r), addDays(ref, 1), last)),
    pastWeather: perRegion((r) => weatherOf(r, daysEndingOn(ref, needs.pastFactorDays))),
    pastEvents: perRegion((r) =>
      between(data.events.get(r), addDays(ref, 1 - needs.pastFactorDays), ref),
    ),
    deliveries: perStation((k) => between(data.deliveries.get(k), addDays(ref, -27), ref)),
  };
}

const cache = new WeakMap<SampleData, Map<string, FuelData>>();

/** The input of one tank for the engine `needs`, or null when the station has no tank of the fuel. */
export function productionInput(
  data: SampleData,
  stationId: string,
  fuel: string,
  ref: string,
  needs: Needs,
): ForecastInput | null {
  const known = cache.get(data) ?? new Map<string, FuelData>();
  cache.set(data, known);
  const k = [fuel, ref, needs.historyDays, needs.pastFactorDays].join('|');
  const loaded = known.get(k) ?? fuelData(data, fuel, ref, needs);
  known.set(k, loaded);
  const tank = loaded.tanks.find((t) => t.stationId === stationId);
  return tank ? buildInput(tank, loaded) : null;
}
