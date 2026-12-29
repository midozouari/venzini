// P8-T1, `pnpm check:same`: proves that a change of the code changed no plan and no forecast. One fingerprint
// (SHA-256 of the whole result, as JSON) for each of the 154 plans of the routing evaluation and for the
// forecast of each station and fuel, compared with fingerprints.json, which is in Git.
// `pnpm check:same --write` replaces the file: only when a change of the results is wanted.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { statisticalForecast } from '../../src/forecast/engine/stat/statistical-engine';
import type { RoutingProblem } from '../../src/routing/engine/routing-types';
import { createPlanner } from '../../src/routing/plan-engine';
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
type Fingerprints = Record<'plans' | 'forecasts', Record<string, string>>;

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

const now: Fingerprints = { plans: planFingerprints(), forecasts: forecastFingerprints() };
const counts = `${Object.keys(now.plans).length} plans and ${Object.keys(now.forecasts).length} forecasts`;

if (process.argv.includes('--write')) {
  writeFileSync(FILE, `${JSON.stringify(now, null, 2)}\n`);
  process.stdout.write(`Written: ${counts}.\n`);
} else {
  const kept = JSON.parse(readFileSync(FILE, 'utf8')) as Fingerprints;
  const changed = (['plans', 'forecasts'] as const).flatMap((kind) =>
    [...new Set([...Object.keys(kept[kind]), ...Object.keys(now[kind])])]
      .filter((name) => kept[kind][name] !== now[kind][name])
      .map((name) => {
        const state = !now[kind][name] ? 'missing' : !kept[kind][name] ? 'new' : 'changed';
        return `  ${kind === 'plans' ? 'plan' : 'forecast'} ${name}: ${state}`;
      }),
  );
  if (changed.length > 0) {
    process.stderr.write(`NOT the same, ${changed.length} of ${counts}:\n${changed.join('\n')}\n`);
    process.exitCode = 1;
  } else process.stdout.write(`Same: ${counts}.\n`);
}
