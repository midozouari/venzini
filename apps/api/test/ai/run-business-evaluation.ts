// Prints TC-AI-05 as Markdown (pnpm --filter @venzini/api eval:business): 28 days with Venzini and with the
// two baselines, from both starts. No gate. The same text is saved in docs/evaluation-results/, so the numbers
// written by hand in docs/ai-evaluation.md can be checked.
import {
  DAYS,
  measures,
  POLICIES,
  simTanks,
  simulate,
  type StartName,
} from './business-simulation';
import { printAndSave } from './evaluation-output';

type Measures = ReturnType<typeof measures>;
const n = (digits: number) => (x: number) =>
  x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const usd = (x: number) => `$${n(2)(x)}`;

const ROWS: [string, keyof Measures, (x: number) => string][] = [
  ['Times a tank reaches 0', 'timesEmpty', n(0)],
  ['Hours at 0', 'hoursEmpty', n(1)],
  ['Litres lost', 'lostL', n(0)],
  ['Average litres above the target', 'aboveL', n(0)],
  ['Average stock (L)', 'averageStockL', n(0)],
  ['km', 'km', n(2)],
  ['Trips', 'trips', n(0)],
  ['Stops', 'stops', n(0)],
  ['Route fuel cost', 'costUsd', usd],
  ['Litres delivered', 'deliveredL', n(0)],
  ['km per 1,000 L delivered', 'kmPer1000L', n(3)],
  ['Route fuel cost per 1,000 L delivered', 'costPer1000L', usd],
  ['Stock at the start (L)', 'startL', n(0)],
  ['Stock at the end (L)', 'endL', n(0)],
  ['Demand (L)', 'demandL', n(0)],
  ['Needed a delivery and got none that day (stations)', 'notServed', n(0)],
  ['Searches stopped by their limit', 'searchesStopped', n(0)],
  ['Litres per stop, average', 'litresPerStop', n(0)],
  ['Litres per stop, median', 'medianStopL', n(0)],
  ['Stops at a station of another warehouse', 'stopsAway', n(0)],
];

async function table(start: StartName): Promise<string[]> {
  const results: Measures[] = [];
  for (const name of POLICIES) results.push(measures(await simulate(name, simTanks(start))));
  return [
    `### Start "${start}"`,
    '',
    `| Measure | ${POLICIES.join(' | ')} |`,
    '| --- | ---: | ---: | ---: |',
    ...ROWS.map(
      ([label, key, show]) => `| ${label} | ${results.map((r) => show(r[key])).join(' | ')} |`,
    ),
    '',
  ];
}

async function main(): Promise<void> {
  const out = [`## TC-AI-05, ${DAYS[0]} to ${DAYS.at(-1)}`, ''];
  for (const start of ['spread', 'low'] as const) out.push(...(await table(start)));
  printAndSave('business-28-days.md', out);
}

void main();
