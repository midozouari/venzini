// The public UK fuel data as the two scripts of this folder read it: the JSON file of ml/src/formula.py, and from it the
// input of an engine for one series and one reference day.
import type { WeatherDay } from '@venzini/contracts';
import { addDays } from '../../src/data/dates';
import type { ForecastEngine, ForecastInput } from '../../src/forecast/engine/forecast-engine';
import { daysEndingOn } from '../../src/forecast/engine/stat/days';

export interface UkInput {
  days: string[];
  referenceDays: string[];
  weather: Record<string, { temp_c: number; condition: 'sunny' | 'cloudy' | 'rain' }[]>;
  holidays: Record<string, { date: string; name: string }[]>;
  series: { place: string; fuel: string; region: string; nation: string; sales: number[] }[];
}

/** What Venzini would load on the reference day; no events, no deliveries. */
export function inputFor(
  uk: UkInput,
  series: UkInput['series'][number],
  ref: string,
  engine: Pick<ForecastEngine, 'historyDays' | 'pastFactorDays' | 'calendarDaysAhead'>,
): ForecastInput {
  const at = uk.days.indexOf(ref);
  const from = Math.max(0, at - engine.historyDays + 1);
  const weatherOf = (days: string[]) =>
    days.map((date): WeatherDay => {
      const day =
        uk.weather[series.region]?.[at + (Date.parse(date) - Date.parse(ref)) / 86_400_000];
      return day
        ? { date, available: true, ...day }
        : { date, available: false, code: 'ERR-AI-02', input: 'weather' };
    });
  const lastDay = addDays(ref, 7 + engine.calendarDaysAhead);
  return {
    stationId: series.place,
    fuelTypeId: series.fuel,
    referenceDate: ref,
    capacityL: 1, // only read for a station with a short history
    sales: uk.days
      .slice(from, at + 1)
      .map((date, i) => ({ date, litres: series.sales[from + i] ?? 0 })),
    similarStations: [],
    weather: weatherOf(daysEndingOn(addDays(ref, 7), 7)),
    events: [],
    pastWeather: weatherOf(daysEndingOn(ref, engine.pastFactorDays)),
    pastEvents: [],
    calendar: (uk.holidays[series.nation] ?? [])
      .filter((h) => h.date >= uk.days[from]! && h.date <= lastDay)
      .map((h) => ({ ...h, holiday: true })),
    pastDeliveries: [],
  };
}
