// P9-T5: the finished engines on the public UK fuel data, for ml/src/engine_proof.py, which writes the input
// file (the format of run-formula-on-uk.ts) and reads the CSV:
//   pnpm --filter @venzini/api exec tsx test/backtest/run-engines-on-uk.ts <input.json> <output.csv>
// For each forecast: the formula, the model alone with its saved range, and fc-auto-1.0.0 with the settings of
// the United Kingdom (Christmas days). Each input is what Venzini would load: 449 days of sales, 84 days of
// past weather, the holidays until 4 days after the week; no events, no deliveries.
import { readFileSync, writeFileSync } from 'node:fs';
import type { WeatherDay } from '@venzini/contracts';
import {
  autoForecast,
  ChoosingForecastEngine,
} from '../../src/forecast/engine/auto/choosing-engine';
import { inputAt } from '../../src/forecast/engine/auto/past-input';
import type { ForecastInput } from '../../src/forecast/engine/forecast-engine';
import { mlFacts, mlForecast, mlWeek } from '../../src/forecast/engine/ml/ml-forecast';
import { type CountrySettings, TUNISIA } from '../../src/forecast/engine/ml/ml-inputs';
import { addDays } from '../../src/data/dates';
import { daysEndingOn } from '../../src/forecast/engine/stat/days';
import { FC_STAT_1_0_0 } from '../../src/forecast/engine/stat/fc-stat.params';
import { statisticalForecast } from '../../src/forecast/engine/stat/statistical-engine';
import { loadModel } from '../../src/forecast/model/load-model';
import type { UkInput } from './run-formula-on-uk';

const UNITED_KINGDOM: CountrySettings = { ...TUNISIA, christmas: true };
const model = loadModel();
const engine = new ChoosingForecastEngine(model, UNITED_KINGDOM);

function inputFor(uk: UkInput, series: UkInput['series'][number], ref: string): ForecastInput {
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

const [inputFile, outputFile] = process.argv.slice(2);
if (!inputFile || !outputFile)
  throw new Error('Usage: run-engines-on-uk.ts <input.json> <output.csv>');
const uk = JSON.parse(readFileSync(inputFile, 'utf8')) as UkInput;
const numbers = (name: string) => [`${name}_litres`, `${name}_low`, `${name}_high`];
const lines = [
  [
    ...['place_id', 'fuel_type_id', 'reference_day', 'days_ahead', 'used', 'widening'],
    ...['formula', 'model', 'auto'].flatMap(numbers),
  ].join(','),
];
for (const series of uk.series)
  for (const ref of uk.referenceDays) {
    const input = inputFor(uk, series, ref);
    const formula = statisticalForecast(inputAt(input, ref, FC_STAT_1_0_0.historyDays)).result;
    const week = mlWeek(mlFacts(input, UNITED_KINGDOM), [], ref)!;
    const alone = mlForecast(input, model, week, 0, formula);
    const { result, choice } = autoForecast(input, model, UNITED_KINGDOM);
    const widening = choice.use === 'model' ? choice.widening : '';
    result.daily.forEach((_, i) =>
      lines.push(
        [
          ...[series.place, series.fuel, ref, i + 1, result.modelVersion, widening],
          ...[formula, alone, result].flatMap((r) => {
            const d = r.daily[i]!;
            return [d.litres, d.bandLow, d.bandHigh];
          }),
        ].join(','),
      ),
    );
  }
writeFileSync(outputFile, `${lines.join('\n')}\n`);
console.log(`${engine.modelVersion}: ${lines.length - 1} forecast days`);
