// Formula or model for one tank (P9-T5): both make the 8 weekly forecasts whose 56 days end on the reference
// day, and the model is used only when it was clearly better. On real UK sales the model wins, on the sample
// data often not, so neither can be the right choice for every tank. Pure.
import { FORECAST_DAYS, hasShortHistory } from '@venzini/contracts';
import type { ForecastInput } from '../forecast-engine';
import { mlFacts, mlLitres, mlRatios, type MlWeek, mlWeek } from '../ml/ml-forecast';
import { type CountrySettings, ML_WINDOW_DAYS } from '../ml/ml-inputs';
import type { MlModel } from '../ml/ml-model';
import { addDays } from '../../../data/dates';
import { daysEndingOn, mean } from '../stat/days';
import { FC_STAT_1_0_0 } from '../stat/fc-stat.params';
import { salesDaysInWindow, toSeries } from '../stat/sales-series';
import { statisticalForecast } from '../stat/statistical-engine';
import { inputAt } from './past-input';

export const COMPARE_WEEKS = 8;
export const COMPARE_DAYS = COMPARE_WEEKS * FORECAST_DAYS;
/** The model must have at most 0.9 × the error of the formula: a tiny difference never changes the choice. */
export const MODEL_MUST_REACH = 0.9;
/** The part of the past days that the range of the model must hold. */
const INSIDE = 0.8;

export type Choice =
  | { use: 'formula'; why: 'short_history' | 'gap' | 'not_enough_days' }
  | { use: 'formula'; why: 'not_better'; formulaMape: number; modelMape: number }
  | { use: 'model'; formulaMape: number; modelMape: number; widening: number };

/** The rule of the choice. Two forecasts with the same error, 0 included, keep the formula. */
export const modelIsBetter = (formulaMape: number, modelMape: number): boolean =>
  modelMape < formulaMape && modelMape <= MODEL_MUST_REACH * formulaMape;

/**
 * How much to add on both sides of the range so that it holds 80% of these past days: the value at the 80%
 * position of the distances outside the range (range_adjustment in ml/src/models.py). Never negative: the
 * range of the model is not made narrower.
 */
export function wideningOf(outside: readonly number[]): number {
  const sorted = [...outside].sort((a, b) => a - b);
  const position = Math.min(Math.ceil((sorted.length + 1) * INSIDE), sorted.length);
  return Math.max(0, sorted[position - 1] ?? 0);
}

interface PastDay {
  week: MlWeek;
  day: MlWeek['days'][number];
  real: number;
  formula: number;
}

/** The 56 past days with both forecasts, or null when one of them cannot be compared. */
function pastDays(input: ForecastInput, country: CountrySettings): PastDay[] | null {
  const sales = toSeries(input.sales);
  const facts = mlFacts(input, country);
  const out: PastDay[] = [];
  for (let w = COMPARE_WEEKS; w >= 1; w--) {
    const ref = addDays(input.referenceDate, -FORECAST_DAYS * w);
    // The inputs of a day read only its past: 28 days of sales up to `ref`, never a later one.
    const week = mlWeek(facts, input.pastEvents, ref);
    if (!week) return null;
    const formula = statisticalForecast(inputAt(input, ref, FC_STAT_1_0_0.historyDays)).result;
    week.days.forEach((day, i) =>
      out.push({ week, day, real: sales.get(day.date)!, formula: formula.daily[i]!.litres }),
    );
  }
  return out;
}

const mape = (days: readonly PastDay[], forecast: (d: PastDay) => number) =>
  100 * mean(days.map((d) => Math.abs(forecast(d) - d.real) / d.real));

export function choose(input: ForecastInput, model: MlModel, country: CountrySettings): Choice {
  const sales = toSeries(input.sales);
  const ref = input.referenceDate;
  if (hasShortHistory(salesDaysInWindow(sales, ref)))
    return { use: 'formula', why: 'short_history' };
  const sold = (day: string) => (sales.get(day) ?? 0) > 0;
  if (!daysEndingOn(ref, ML_WINDOW_DAYS).every(sold)) return { use: 'formula', why: 'gap' };
  // The oldest of the 56 days is forecast from the 28 days before it, so 84 days without a hole are needed.
  if (!daysEndingOn(ref, ML_WINDOW_DAYS + COMPARE_DAYS).every(sold))
    return { use: 'formula', why: 'not_enough_days' };
  const days = pastDays(input, country);
  if (!days) return { use: 'formula', why: 'not_enough_days' };
  const formulaMape = mape(days, (d) => d.formula);
  const modelMape = mape(days, (d) => mlLitres(model, d.week, d.day));
  if (!modelIsBetter(formulaMape, modelMape))
    return { use: 'formula', why: 'not_better', formulaMape, modelMape };
  const outside = days.map((d) => {
    const range = mlRatios(model, d.day);
    const real = d.real / d.week.window.average;
    return Math.max(range.low - real, real - range.high);
  });
  return { use: 'model', formulaMape, modelMape, widening: wideningOf(outside) };
}
