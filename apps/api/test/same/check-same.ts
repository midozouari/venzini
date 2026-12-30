// P8-T1, `pnpm check:same`: proves that a change of the code changed no plan and no forecast. One fingerprint
// (SHA-256 of the whole result, as JSON) for each of the 154 plans of the routing evaluation and for the
// forecast of each station and fuel, compared with fingerprints.json, which is in Git. These two use the
// formula, fc-stat-1.0.0. Since P9-T5 the same with the engine the API uses, fc-auto-1.0.0: `engineForecasts`,
// and `enginePlans` for the scenarios and the 100 plans of TC-AI-03. The run also says which tanks use the
// model, and which plans are therefore not those of the formula.
// `pnpm check:same --write` replaces the file: only when a change of the results is wanted.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  autoForecast,
  ChoosingForecastEngine,
} from '../../src/forecast/engine/auto/choosing-engine';
import { statisticalForecast } from '../../src/forecast/engine/stat/statistical-engine';
import { loadModel } from '../../src/forecast/model/load-model';
import type { RoutingProblem } from '../../src/routing/engine/routing-types';
import { createPlanner } from '../../src/routing/plan-engine';
import { productionInput } from '../ai/production-input';
import { problemOf, rawInstance, SCENARIOS, tcAi03Problems } from '../ai/routing-instances';
import {
  knownInstance,
  MORE_INSTANCES,
  newInstance,
  SMALL_INSTANCES,
  smallInstance,
} from '../ai/small-instances';
import { inputFor, loadSampleData } from '../backtest/forecast-backtest';

const FILE = join(__dirname, 'fingerprints.json');
const KINDS = ['plans', 'forecasts', 'engineForecasts', 'enginePlans'] as const;
type Kind = (typeof KINDS)[number];
type Fingerprints = Record<Kind, Record<string, string>>;

const fingerprint = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

function planFingerprints(): Record<string, string> {
  const raws = new Map(SCENARIOS.map((sc) => [sc, rawInstance(sc)]));
  const numbered = (name: string, n: number, make: (i: number) => RoutingProblem) =>
    Array.from({ length: n }, (_, i): [string, RoutingProblem] => [`${name} #${i}`, make(i)]);
  const problems: [string, RoutingProblem][] = [
    ...SCENARIOS.map((sc): [string, RoutingProblem] => [sc, problemOf(raws.get(sc)!)]),
    ...numbered('small', SMALL_INSTANCES, smallInstance),
    ...numbered('known', MORE_INSTANCES, knownInstance),
    ...numbered('new', MORE_INSTANCES, newInstance),
    ...tcAi03Problems(raws).map((p, i): [string, RoutingProblem] => [`TC-AI-03 plan ${i + 1}`, p]),
  ];
  return solved(problems);
}

/** The scenarios and TC-AI-03 with the forecasts the API plans with. */
function enginePlanFingerprints(): Record<string, string> {
  const raws = new Map(SCENARIOS.map((sc) => [sc, rawInstance(sc, 'auto')]));
  return solved([
    ...SCENARIOS.map((sc): [string, RoutingProblem] => [sc, problemOf(raws.get(sc)!)]),
    ...tcAi03Problems(raws).map((p, i): [string, RoutingProblem] => [`TC-AI-03 plan ${i + 1}`, p]),
  ]);
}

function solved(problems: readonly [string, RoutingProblem][]): Record<string, string> {
  const planner = createPlanner();
  return Object.fromEntries(
    problems.map(([name, p]) => {
      const outcome = planner.solve(p);
      if (outcome.kind !== 'plan') throw new Error(`${name} gives no plan`);
      return [name, fingerprint(outcome)];
    }),
  );
}

function forecastFingerprints(): Record<string, string> {
  const data = loadSampleData();
  const all: Record<string, string> = {};
  for (const { id } of data.stations)
    for (const fuel of data.fuels) {
      const input = inputFor(data, id, fuel, data.referenceDate);
      if (input) all[`${id} ${fuel}`] = fingerprint(statisticalForecast(input));
    }
  return all;
}

const usesModel: string[] = [];

function engineForecastFingerprints(): Record<string, string> {
  const data = loadSampleData();
  const model = loadModel();
  const engine = new ChoosingForecastEngine(model);
  const all: Record<string, string> = {};
  for (const { id } of data.stations)
    for (const fuel of data.fuels) {
      const input = productionInput(data, id, fuel, data.referenceDate, engine);
      if (!input) continue;
      const { result } = autoForecast(input, model);
      if (result.modelVersion === 'fc-ml-1.0.0') usesModel.push(`${id} ${fuel}`);
      all[`${id} ${fuel}`] = fingerprint(result);
    }
  return all;
}

const now: Fingerprints = {
  plans: planFingerprints(),
  forecasts: forecastFingerprints(),
  engineForecasts: engineForecastFingerprints(),
  enginePlans: enginePlanFingerprints(),
};
const other = Object.keys(now.enginePlans).filter((n) => now.enginePlans[n] !== now.plans[n]);
process.stdout.write(
  `The model is used for: ${usesModel.join(', ') || 'no tank'}. Plans that are not those of the formula: ${other.length} of ${Object.keys(now.enginePlans).length}.\n`,
);
const counts = KINDS.map((kind) => `${Object.keys(now[kind]).length} ${kind}`).join(', ');

if (process.argv.includes('--write')) {
  writeFileSync(FILE, `${JSON.stringify(now, null, 2)}\n`);
  process.stdout.write(`Written: ${counts}.\n`);
} else {
  const kept = JSON.parse(readFileSync(FILE, 'utf8')) as Fingerprints;
  const changed = KINDS.flatMap((kind) =>
    [...new Set([...Object.keys(kept[kind] ?? {}), ...Object.keys(now[kind])])]
      .filter((name) => kept[kind]?.[name] !== now[kind][name])
      .map((name) => {
        const state = !now[kind][name] ? 'missing' : !kept[kind]?.[name] ? 'new' : 'changed';
        return `  ${kind} ${name}: ${state}`;
      }),
  );
  if (changed.length > 0) {
    process.stderr.write(`NOT the same, ${changed.length} of ${counts}:\n${changed.join('\n')}\n`);
    process.exitCode = 1;
  } else process.stdout.write(`Same: ${counts}.\n`);
}
