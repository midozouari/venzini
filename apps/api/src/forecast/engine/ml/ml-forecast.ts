// One tank's week by the trained model (P9-T5): the ratios of the seven days, then litres, range, factors
// and confidence. The local events are unknown to the model, so its answer is multiplied by the event factor
// of the formula (Equation 4). Pure.
import { FORECAST_DAYS, type LocalEvent, type WeatherDay } from '@venzini/contracts';
import type { CalendarEntry } from '../../../data/data.types';
import type {
  FactorResult,
  ForecastDayResult,
  ForecastInput,
  ForecastResult,
} from '../forecast-engine';
import { addDays } from '../../../data/dates';
import { eventFactor, holidayDays, impactPct } from '../stat/factors';
import { toSeries } from '../stat/sales-series';
import {
  type CountrySettings,
  type MlFacts,
  type MlInputs,
  mlInputs,
  type MlWindow,
  mlWindow,
  NEAR_DAYS,
  seasonOf,
  toRow,
} from './ml-inputs';
import { ML_VERSION, type MlModel, predictMiddle, predictRatios, type Ratios } from './ml-model';

/** What the model reads of a tank; `past` holds the weather and events before the target days too. */
export function mlFacts(input: ForecastInput, country: CountrySettings): MlFacts {
  const temperature = new Map<string, number>();
  for (const w of [...input.pastWeather, ...input.weather])
    if (w.available) temperature.set(w.date, w.temp_c);
  return {
    diesel: input.fuelTypeId === 'DIESEL',
    sales: toSeries(input.sales),
    temperature,
    holidays: holidayDays(input.calendar),
    country,
  };
}

/** One target day, ready for the trees. */
export interface MlDay {
  date: string;
  inputs: MlInputs;
  /** Equation 4 for this day: 1 without event. */
  event: number;
}

export interface MlWeek {
  window: MlWindow;
  days: MlDay[];
}

/** The seven target days after `ref`; null when the model cannot be used (a day without sales in the 28). */
export function mlWeek(facts: MlFacts, events: readonly LocalEvent[], ref: string): MlWeek | null {
  const window = mlWindow(facts, ref);
  if (!window) return null;
  const days = Array.from({ length: FORECAST_DAYS }, (_, i): MlDay => {
    const date = addDays(ref, i + 1);
    const event = Math.max(0, eventFactor(events.filter((e) => e.date === date)));
    return { date, inputs: mlInputs(facts, window, i + 1), event };
  });
  return { window, days };
}

/** The middle forecast of a day in whole litres. */
export const mlLitres = (model: MlModel, week: MlWeek, day: MlDay): number =>
  Math.round(predictMiddle(model, toRow(day.inputs)) * day.event * week.window.average);

/** The three ratios of a day, local events included. */
export function mlRatios(model: MlModel, day: MlDay): Ratios {
  const r = predictRatios(model, toRow(day.inputs));
  return { low: r.low * day.event, middle: r.middle * day.event, high: r.high * day.event };
}

/**
 * The week as a ForecastResult. The confidence comes from `formula`, the statistical forecast of the same
 * input: Equations 8, 9 and 12 use only the past sales, the horizon and the missing inputs, so they are the
 * same for both (BR-27, FR-21). `widening` (≥ 0, a ratio) is added on both sides of the range.
 */
export function mlForecast(
  input: ForecastInput,
  model: MlModel,
  week: MlWeek,
  widening: number,
  formula: ForecastResult,
): ForecastResult {
  const litres = (ratio: number) => Math.round(ratio * week.window.average);
  const daily = week.days.map((day, i): ForecastDayResult => {
    const r = mlRatios(model, day);
    return {
      ...formula.daily[i]!,
      date: day.date,
      litres: litres(r.middle),
      bandLow: litres(Math.max(0, r.low - widening)),
      bandHigh: litres(r.high + widening),
    };
  });
  return {
    ...formula,
    modelVersion: ML_VERSION,
    daily,
    degraded: false,
    factors: mlFactors(input, model, week, formula),
  };
}

const pct1 = (ratio: number) => Math.round((ratio - 1) * 1000) / 10 || 0;

/** The middle of each month: "without the season" is the average of these twelve answers. */
const MONTH_MIDDLES = Array.from(
  { length: 12 },
  (_, m) => `2026-${String(m + 1).padStart(2, '0')}-15`,
).map(seasonOf);

/**
 * The factors of the model (FR-22). The effect of an input is the model's answer with it ÷ without it:
 * no temperature = missing; no holiday = none within 5 days; no season = the average over the twelve months.
 */
function mlFactors(
  input: ForecastInput,
  model: MlModel,
  week: MlWeek,
  formula: ForecastResult,
): FactorResult[] {
  const answer = (day: MlDay, change: Partial<MlInputs> = {}) =>
    predictMiddle(model, toRow({ ...day.inputs, ...change }));
  const effect = (day: MlDay, without: number) => (without > 0 ? answer(day) / without : 1);
  const season = week.days.map((day) => {
    const all = MONTH_MIDDLES.map((month) => answer(day, month));
    return effect(day, all.reduce((a, b) => a + b, 0) / all.length);
  });
  const weather = week.days.map((day) =>
    effect(day, answer(day, { temperature_vs_28_days: Number.NaN })),
  );
  const noHoliday = { is_holiday: 0, days_to_holiday: NEAR_DAYS, days_since_holiday: NEAR_DAYS };
  const holidays = week.days.map((day) => effect(day, answer(day, noHoliday)));

  const day1 = week.days[0]!;
  const weekday =
    day1.inputs.same_weekday_1 +
    day1.inputs.same_weekday_2 +
    day1.inputs.same_weekday_3 +
    day1.inputs.same_weekday_4;
  return [
    {
      factor: 'recent_sales',
      impactPct: 0,
      available: true,
      averageLitres: Math.round((weekday / 4) * week.window.average),
      day: day1.date,
      degraded: false,
    },
    { factor: 'seasonality', byModel: true, impactPct: impactPct(season), available: true },
    temperatureFactor(input.weather, week, weather),
    // The events change the model's litres exactly as they change the formula's.
    formula.factors.find((f) => f.factor === 'local_events')!,
    holidayFactor(input.calendar, week, holidays),
    { factor: 'previous_orders', impactPct: 0, available: false, ratioPct: null },
  ];
}

/** The day whose temperature moves the forecast most; none under 0.1%. */
function temperatureFactor(
  weather: readonly WeatherDay[],
  week: MlWeek,
  effects: readonly number[],
): FactorResult {
  const size = (i: number) => Math.abs(pct1(effects[i]!));
  const top = week.days.reduce((best, _, i) => (size(i) > size(best) ? i : best), 0);
  const day = weather.find((w) => w.date === week.days[top]!.date);
  const missingDays = week.days.filter(
    (d) => !weather.some((w) => w.date === d.date && w.available),
  ).length;
  const pastMissing = Number.isNaN(week.window.averageTemperature);
  return {
    factor: 'weather',
    byModel: true,
    impactPct: impactPct(effects),
    available: missingDays === 0 && !pastMissing,
    strongest:
      day?.available && size(top) > 0
        ? { date: day.date, tempC: day.temp_c, effectPct: pct1(effects[top]!) }
        : null,
    missingDays,
    pastMissing,
  };
}

/** The first holiday of the week with its effect on that day. */
function holidayFactor(
  calendar: readonly CalendarEntry[],
  week: MlWeek,
  effects: readonly number[],
): FactorResult {
  const at = week.days.findIndex((d) => d.inputs.is_holiday === 1);
  const date = week.days[at]?.date;
  const entry = calendar.find((c) => c.holiday && c.date === date);
  return {
    factor: 'calendar',
    byModel: true,
    impactPct: impactPct(effects),
    available: true,
    holiday: entry
      ? { date: entry.date, name: entry.name, effectPct: Math.round((effects[at]! - 1) * 100) || 0 }
      : null,
  };
}
