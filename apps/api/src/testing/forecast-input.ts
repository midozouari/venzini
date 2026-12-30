// Test builders for ForecastInput (ALG-01). Kept out of the build and of coverage (src/testing).
import type { WeatherDay } from '@venzini/contracts';
import type { SalesDay } from '../data/data.types';
import type { ForecastInput } from '../forecast/engine/forecast-engine';
import { addDays } from '../forecast/engine/stat/days';

/** Daily sales on every day from `from` to `to`, litres given by `litres(day)` (null = no sales row). */
export function dailySales(
  from: string,
  to: string,
  litres: (day: string) => number | null,
): SalesDay[] {
  const out: SalesDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const l = litres(d);
    if (l !== null) out.push({ date: d, litres: l });
  }
  return out;
}

/** Plain weather (20 °C, sunny) on the 7 days after `referenceDate`. */
export function plainWeek(referenceDate: string): Extract<WeatherDay, { available: true }>[] {
  return Array.from({ length: 7 }, (_, i) => ({
    date: addDays(referenceDate, i + 1),
    available: true as const,
    temp_c: 20,
    condition: 'sunny' as const,
  }));
}

/**
 * A station with 1,000 L every day for 393 days up to 2026-11-02 (a Monday), plain weather, no event,
 * no holiday, no similar station.
 */
export function forecastInput(over: Partial<ForecastInput> = {}): ForecastInput {
  const referenceDate = over.referenceDate ?? '2026-11-02';
  return {
    stationId: 'ST014',
    fuelTypeId: 'P95',
    referenceDate,
    capacityL: 24_000,
    sales: dailySales(addDays(referenceDate, -392), referenceDate, () => 1000),
    similarStations: [],
    weather: plainWeek(referenceDate),
    events: [],
    pastWeather: [],
    pastEvents: [],
    calendar: [],
    pastDeliveries: [],
    ...over,
  };
}
