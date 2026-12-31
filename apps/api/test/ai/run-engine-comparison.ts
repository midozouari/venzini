// P9-T5: the formula, the model and the engine that chooses, on the sample data (pnpm --filter @venzini/api
// eval:engines [weeks]). `weeks` weekly forecasts of each tank (52 by default), the last one ending on the latest sales
// day; the last 4 are the held-back period of TC-AI-01. The same text is saved in docs/evaluation-results/, so the
// numbers written by hand in docs/ai-evaluation.md can be checked.
import { HOLDOUT_START } from '@venzini/sample-data/dataset';
import {
  autoForecast,
  ChoosingForecastEngine,
} from '../../src/forecast/engine/auto/choosing-engine';
import type { ForecastResult } from '../../src/forecast/engine/forecast-engine';
import { mlFacts, mlForecast, mlWeek } from '../../src/forecast/engine/ml/ml-forecast';
import { TUNISIA } from '../../src/forecast/engine/ml/ml-inputs';
import { addDays } from '../../src/data/dates';
import { loadModel } from '../../src/forecast/model/load-model';
import { statisticalForecast } from '../../src/forecast/engine/stat/statistical-engine';
import { FC_STAT_1_0_0 } from '../../src/forecast/engine/stat/fc-stat.params';
import { inputAt } from '../../src/forecast/engine/auto/past-input';
import { loadSampleData } from '../backtest/forecast-backtest';
import { type EvalPoint, scores } from './forecast-evaluation';
import { printAndSave } from './evaluation-output';
import { productionInput } from './production-input';

const weeks = Number(process.argv[2] ?? 52);
const data = loadSampleData();
const model = loadModel();
const engine = new ChoosingForecastEngine(model);

type Name = 'formula' | 'model' | 'chooser';
const points: Record<Name, EvalPoint[]> = { formula: [], model: [], chooser: [] };
/** The formula on the days where the model alone can forecast, and all on the days the model was chosen for. */
const sameDays: EvalPoint[] = [];
const chosen: Record<'formula' | 'saved' | 'model', EvalPoint[]> = {
  formula: [],
  saved: [],
  model: [],
};
const why = new Map<string, number>();

for (let w = weeks; w >= 1; w--) {
  const ref = addDays(data.referenceDate, -7 * w);
  for (const s of data.stations)
    for (const fuel of data.fuels) {
      const input = productionInput(data, s.id, fuel, ref, engine);
      if (!input) continue;
      const actuals = data.salesByDay.get(`${s.id}|${fuel}`)!;
      const toPoints = (r: ForecastResult) =>
        r.daily.flatMap((d): EvalPoint[] => {
          const actual = actuals.get(d.date);
          if (actual === undefined) return [];
          return [
            {
              ...{ week: w, stationId: s.id, region: s.region, fuel, date: d.date, actual },
              ...{ litres: d.litres, low: d.bandLow, high: d.bandHigh, version: r.modelVersion },
            },
          ];
        });
      const formula = statisticalForecast(inputAt(input, ref, FC_STAT_1_0_0.historyDays)).result;
      const auto = autoForecast(input, model);
      const reason = auto.choice.use === 'model' ? 'model' : auto.choice.why;
      why.set(reason, (why.get(reason) ?? 0) + 1);
      points.formula.push(...toPoints(formula));
      points.chooser.push(...toPoints(auto.result));
      const week = mlWeek(mlFacts(input, TUNISIA), input.events, ref);
      if (!week) continue;
      // The model alone, with its saved range (no widening).
      const alone = mlForecast(input, model, week, 0, formula);
      points.model.push(...toPoints(alone));
      sameDays.push(...toPoints(formula));
      if (auto.choice.use === 'model') {
        chosen.formula.push(...toPoints(formula));
        chosen.saved.push(...toPoints(alone));
        chosen.model.push(...toPoints(auto.result));
      }
    }
}

const row = (name: string, list: readonly EvalPoint[]) => {
  const s = scores(list);
  return `| ${name} | ${s.n} | ${s.mape.toFixed(2)}% | ${s.bias.toFixed(2)}% | ${s.coverage.toFixed(1)}% |`;
};
const table = (keep: (p: EvalPoint) => boolean) => [
  '| Forecast | Days | MAPE | Bias | Coverage |',
  '| --- | ---: | ---: | ---: | ---: |',
  row('Formula alone, every day', points.formula.filter(keep)),
  row('Formula alone, the days the model can forecast', sameDays.filter(keep)),
  row('Model alone, the days it can forecast', points.model.filter(keep)),
  row('Chooser (fc-auto-1.0.0), every day', points.chooser.filter(keep)),
  row('Where the model was chosen: the formula', chosen.formula.filter(keep)),
  row('Where the model was chosen: the model, saved range', chosen.saved.filter(keep)),
  row('Where the model was chosen: the model, range of each tank', chosen.model.filter(keep)),
];
printAndSave(`engines-${weeks}-weeks.md`, [
  `## ${weeks} weeks`,
  ...table(() => true),
  '',
  `## Held-back period, from ${HOLDOUT_START}`,
  ...table((p) => p.date >= HOLDOUT_START),
  '',
  `Choices: ${[...why].map(([k, n]) => `${k} ${n}`).join(', ')}`,
  '',
  '## The latest reference date',
  ...data.stations.flatMap((s) =>
    data.fuels.flatMap((fuel) => {
      const input = productionInput(data, s.id, fuel, data.referenceDate, engine);
      if (!input) return [];
      const { choice } = autoForecast(input, model);
      const errors =
        'modelMape' in choice
          ? ` formula ${choice.formulaMape.toFixed(2)}%, model ${choice.modelMape.toFixed(2)}%`
          : '';
      const range = choice.use === 'model' ? `, range + ${choice.widening.toFixed(4)}` : '';
      return [`${s.id} ${fuel}: ${choice.use === 'model' ? 'MODEL' : choice.why}${errors}${range}`];
    }),
  ),
]);
