// ALG-01 (SDD 5.9.1), the demand part of fc-stat-1.0.0: 7 daily litres from the weekday baseline and the
// multipliers of Equation 1, without noise (P5-T1). Confidence, band and the uncertain flag (ALG-02) are
// added by confidence.ts; statistical-engine.ts joins both. Pure: same input, same output (NFR-13).
import { FORECAST_DAYS, type WeatherDay } from '@venzini/contracts';
import type { ForecastInput } from '../forecast-engine';
import { weekdayBaseline } from './baseline';
import { buildFactors } from './demand-factors';
import { addDays } from '../../../data/dates';
import { monthOf } from './days';
import { FC_STAT_1_0_0, type StatParams } from './fc-stat.params';
import {
  eventFactor,
  holidayDays,
  holidayFactor,
  monthlyIndexes,
  ordersFactor,
  seasonFactor,
  weatherFactor,
  type MonthlyIndexes,
  type Multiplier,
} from './factors';
import type { DemandDay, DemandForecast, DemandMultipliers } from './demand.types';
import { forecastSeries, NoUsableSalesError, type Series } from './sales-series';

interface DayContext {
  input: ForecastInput;
  params: StatParams;
  series: Series;
  excluded: ReadonlySet<string>;
  holidays: ReadonlySet<string>;
  indexes: MonthlyIndexes | null;
  holiday: Multiplier;
  orders: Multiplier;
}

/**
 * The 7-day demand forecast. Throws NoUsableSalesError when neither the station nor any similar station
 * has usable sales.
 */
export function forecastDemand(
  input: ForecastInput,
  params: StatParams = FC_STAT_1_0_0,
): DemandForecast {
  const { series, baseline, similar } = forecastSeries(input);
  const holidays = holidayDays(input.calendar);
  const excluded = params.holiday.excludeFromBaseline ? holidays : new Set<string>();
  const ctx: DayContext = {
    input,
    params,
    series,
    excluded,
    holidays,
    indexes: monthlyIndexes(series, input.referenceDate, params.season),
    holiday: holidayFactor(series, holidays, excluded, input.referenceDate, params),
    orders: ordersFactor(),
  };
  const daily = Array.from({ length: FORECAST_DAYS }, (_, i) =>
    demandDay(ctx, addDays(input.referenceDate, i + 1)),
  );
  return {
    modelVersion: params.version,
    daily,
    baseline,
    series,
    similar,
    degraded: daily.some((d) => d.degraded),
    factors: buildFactors({
      referenceDate: input.referenceDate,
      daily,
      calendar: input.calendar,
      events: input.events,
      indexes: ctx.indexes,
      holiday: ctx.holiday,
      orders: ctx.orders,
    }),
  };
}

function demandDay(ctx: DayContext, date: string): DemandDay {
  const { input, params } = ctx;
  const base = weekdayBaseline(ctx.series, date, input.referenceDate, ctx.excluded, params.weekday);
  if (!base) throw new NoUsableSalesError(input.stationId, input.fuelTypeId);
  const denominator =
    params.season.denominator === 'reference_month'
      ? [monthOf(input.referenceDate)]
      : base.days.map(monthOf);
  const season = seasonFactor(ctx.indexes, monthOf(date), denominator, params.season);
  const weather = input.weather.find((w) => w.date === date) ?? missingWeather(date);
  const multipliers: DemandMultipliers = {
    season: season.value,
    weather: weatherFactor(weather, params.weather).value,
    event: eventFactor(input.events.filter((e) => e.date === date)),
    calendar: ctx.holidays.has(date) ? ctx.holiday.value : 1,
    orders: ctx.orders.value,
  };
  const product = Object.values(multipliers).reduce((a, b) => a * b, 1);
  return {
    date,
    litres: Math.max(0, Math.round(base.litres * product)),
    baselineLitres: base.litres,
    baselineValues: base.days.length,
    degraded: base.degraded,
    multipliers,
    seasonAvailable: season.available,
    weather,
  };
}

function missingWeather(date: string): WeatherDay {
  return { date, available: false, code: 'ERR-AI-02', input: 'weather' };
}
