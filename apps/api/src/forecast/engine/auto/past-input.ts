// What was known on an earlier day (P9-T5): the same ForecastInput, cut at that day, for the past forecasts
// that compare the formula and the model. Pure.
import { FORECAST_DAYS, type WeatherDay } from '@venzini/contracts';
import type { ForecastInput } from '../forecast-engine';
import { addDays } from '../../../data/dates';

const between = <T extends { date: string }>(rows: readonly T[], from: string, to: string): T[] =>
  rows.filter((r) => r.date >= from && r.date <= to);

/**
 * The input of the formula with the reference day `ref`: `historyDays` of sales up to `ref`, and the weather
 * and events of the seven days after it. No sale after `ref` is in it. On an earlier day the weather of the
 * target days is the REAL one, because no old weather forecast is stored: this flatters both forecasts a
 * little, and equally.
 */
export function inputAt(input: ForecastInput, ref: string, historyDays: number): ForecastInput {
  const from = addDays(ref, 1 - historyDays);
  const [day1, last] = [addDays(ref, 1), addDays(ref, FORECAST_DAYS)];
  const known = new Map([...input.pastWeather, ...input.weather].map((w) => [w.date, w]));
  return {
    ...input,
    referenceDate: ref,
    sales: between(input.sales, from, ref),
    similarStations: input.similarStations.map((s) => ({
      ...s,
      sales: between(s.sales, from, ref),
    })),
    weather: Array.from({ length: FORECAST_DAYS }, (_, i): WeatherDay => {
      const date = addDays(day1, i);
      return known.get(date) ?? { date, available: false, code: 'ERR-AI-02', input: 'weather' };
    }),
    events: between([...input.pastEvents, ...input.events], day1, last),
    calendar: between(input.calendar, from, last),
    pastWeather: [],
    pastEvents: [],
    pastDeliveries: input.pastDeliveries.filter((d) => d.date <= ref),
  };
}
