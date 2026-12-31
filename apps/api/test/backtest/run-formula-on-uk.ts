// P9-T4: the REAL statistical engine (fc-stat-1.0.0) on the public UK fuel data, for ml/notebooks/05_final_test.ipynb.
// ml/src/formula.py writes the input file, runs this script and turns its output into a small Parquet file:
//   pnpm --filter @venzini/api exec tsx test/backtest/run-formula-on-uk.ts <input.json> <output.csv>
// Each forecast gets what Venzini would give: the last 393 days of sales, the bank holidays of the nation, the
// temperature and condition of the 7 target days, no events, no deliveries.
import { readFileSync, writeFileSync } from 'node:fs';
import { FC_STAT_1_0_0, type StatParams } from '../../src/forecast/engine/stat/fc-stat.params';
import {
  StatisticalForecastEngine,
  statisticalForecast,
} from '../../src/forecast/engine/stat/statistical-engine';
import { inputFor, type UkInput } from './uk-input';

/** Version D of docs/forecast-backtest.md: measured only (docs/backlog.md, P5-T2). */
const VERSION_D: StatParams = {
  ...FC_STAT_1_0_0,
  season: { ...FC_STAT_1_0_0.season, denominator: 'baseline_days' },
};

const formulaEngine = new StatisticalForecastEngine();

const [inputFile, outputFile] = process.argv.slice(2);
if (!inputFile || !outputFile)
  throw new Error('Usage: run-formula-on-uk.ts <input.json> <output.csv>');
const uk = JSON.parse(readFileSync(inputFile, 'utf8')) as UkInput;
const lines = [
  'place_id,fuel_type_id,reference_day,days_ahead,litres,low,high,confidence,litres_d,low_d,high_d',
];
for (const series of uk.series) {
  for (const ref of uk.referenceDays) {
    const input = inputFor(uk, series, ref, formulaEngine);
    const formula = statisticalForecast(input).result.daily;
    const versionD = statisticalForecast(input, VERSION_D).result.daily;
    formula.forEach((b, i) => {
      const d = versionD[i]!;
      lines.push(
        [
          ...[series.place, series.fuel, ref, i + 1],
          ...[b.litres, b.bandLow, b.bandHigh, b.confidence],
          ...[d.litres, d.bandLow, d.bandHigh],
        ].join(','),
      );
    });
  }
}
writeFileSync(outputFile, `${lines.join('\n')}\n`);
console.log(`${FC_STAT_1_0_0.version}: ${lines.length - 1} forecast days`);
