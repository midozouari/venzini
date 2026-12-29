// `tsx test/browser/prepare.ts SC-01 SC-06 …` prepares a run of the browser tests: the API in one file and a
// ready-made database per scenario. Without a scenario it removes every database of the browser tests
// (e2e/real/run.ts, before and after a run).
import { isScenario } from '@venzini/sample-data/dataset';
import { makeReady, removeAll } from './databases';
import { makeOneFile } from './one-file';

const names = process.argv.slice(2);
const scenarios = names.filter(isScenario);
if (scenarios.length !== names.length) throw new Error(`Unknown scenario in: ${names.join(' ')}`);

const work =
  scenarios.length > 0 ? Promise.all([makeOneFile(), makeReady(scenarios)]) : removeAll();
work.catch((error: unknown) => {
  console.error('The browser tests could not be prepared.', error);
  process.exit(1);
});
