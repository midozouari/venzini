// Prints the P5-T7 AI evaluation as Markdown (pnpm --filter @venzini/api eval:forecast): TC-AI-01 against its
// gates, then without a gate per fuel, per region, the 5 worst series and the same evaluation with no
// weather; TC-AI-01b per series. The numbers go into docs/ai-evaluation.md by hand.
import type { ForecastInput, ForecastResult } from '../../src/forecast/engine/forecast-engine';
import { loadSampleData, type SampleData } from '../backtest/forecast-backtest';
import {
  boundEngine,
  brokenGates,
  evaluate,
  gapDays,
  GATES,
  scores,
  scoresBy,
  withoutTenPercent,
  withoutWeather,
  type Scores,
} from './forecast-evaluation';
import { productionInput } from './production-input';

const f1 = (n: number) => n.toFixed(1);
const signed = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;
const row = (label: string, s: Scores) =>
  `| ${label} | ${s.n} | ${f1(s.mape)}% | ${signed(s.bias)}% | ${f1(s.coverage)}% |`;
const HEAD = [
  '| Group | Days | MAPE | Bias | 80% band coverage |',
  '| --- | ---: | ---: | ---: | ---: |',
];

const data = loadSampleData();
const engine = boundEngine();

/** Every series forecast at 02 Nov 2026 from `from`, its input changed by `adapt`. */
async function at02Nov(
  from: SampleData,
  adapt: (input: ForecastInput) => ForecastInput = (input) => input,
): Promise<Map<string, ForecastResult>> {
  const out = new Map<string, ForecastResult>();
  for (const s of data.stations)
    for (const fuel of data.fuels) {
      const input = productionInput(from, s.id, fuel, from.referenceDate, engine);
      if (input) out.set(`${s.id} ${fuel}`, await engine.forecast(adapt(input)));
    }
  return out;
}

async function main(): Promise<void> {
  const points = await evaluate(engine, data);
  const all = scores(points);
  const dry = await evaluate(engine, data, { adapt: withoutWeather });
  const series = scoresBy(points, (p) => `${p.stationId} ${p.fuel}`);
  const worst = [...series].sort(([, a], [, b]) => b.mape - a.mape).slice(0, 5);

  const normal = await at02Nov(data);
  const noWeather = await at02Nov(data, withoutWeather);
  const thinned = withoutTenPercent(data, data.referenceDate);
  const thin = await at02Nov(thinned);
  const thinRows = [...normal.keys()].map((k) => {
    const [id, fuel] = k.split(' ') as [string, string];
    const before = gapDays(data, id, fuel, data.referenceDate);
    const after = gapDays(thinned, id, fuel, data.referenceDate);
    return {
      k,
      before,
      after,
      c0: normal.get(k)!.overallConfidence,
      c1: thin.get(k)!.overallConfidence,
      reasons: thin.get(k)!.confidenceNotes.reasons.join(', '),
    };
  });
  const drops = [...normal.keys()].map(
    (k) => normal.get(k)!.overallConfidence - noWeather.get(k)!.overallConfidence,
  );

  const out = [
    `## TC-AI-01 (${engine.modelVersion}), 06 Oct – 02 Nov 2026`,
    '',
    ...HEAD,
    row('All series', all),
    '',
    `Gates: MAPE ≤ ${GATES.mapeMax}%, |bias| ≤ ${GATES.absBiasMax}%, coverage ≥ ${GATES.coverageMin}% → ${brokenGates(all).join('; ') || '**all pass**'} (MAPE ${all.mape.toFixed(3)}%, bias ${all.bias.toFixed(3)}%, coverage ${all.coverage.toFixed(3)}%).`,
    '',
    '### Per fuel (no gate)',
    '',
    ...HEAD,
    ...scoresBy(points, (p) => p.fuel).map(([g, s]) => row(g, s)),
    '',
    '### Per region (no gate)',
    '',
    ...HEAD,
    ...scoresBy(points, (p) => p.region).map(([g, s]) => row(g, s)),
    '',
    '### Per week (no gate)',
    '',
    ...HEAD,
    ...scoresBy(points, (p) => `Week ${p.week}`).map(([g, s]) => row(g, s)),
    '',
    '### 5 worst series by MAPE (no gate)',
    '',
    ...HEAD,
    ...worst.map(([g, s]) => row(g, s)),
    '',
    '### No weather (no gate): every target day without weather',
    '',
    ...HEAD,
    row('All series', scores(dry)),
    ...scoresBy(dry, (p) => p.fuel).map(([g, s]) => row(g, s)),
    '',
    '## TC-AI-01b at 02 Nov 2026',
    '',
    `No weather: overall confidence lower by ${Math.min(...drops)} to ${Math.max(...drops)} points; uncertain ${[...noWeather.values()].filter((r) => r.uncertain).length} of ${noWeather.size}.`,
    '',
    '10% of the sales history removed (seed 42): series whose overall confidence does not drop',
    '',
    '| Series | Missing of 28 before | after | Confidence before | after | Reasons after |',
    '| --- | ---: | ---: | ---: | ---: | --- |',
    ...thinRows
      .filter((r) => r.c1 >= r.c0)
      .map(
        (r) => `| ${r.k} | ${r.before} | ${r.after} | ${r.c0}% | ${r.c1}% | ${r.reasons || '–'} |`,
      ),
    '',
    `Confidence dropped for ${thinRows.filter((r) => r.c1 < r.c0).length} of ${thinRows.length}; the 5% rule newly applied to ${thinRows.filter((r) => r.before < 2 && r.after >= 2).length}.`,
    '',
    'All series (10% removed):',
    '',
    '| Series | Missing of 28 before | after | Confidence before | after |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...thinRows.map((r) => `| ${r.k} | ${r.before} | ${r.after} | ${r.c0}% | ${r.c1}% |`),
    '',
  ];
  process.stdout.write(`${out.join('\n')}\n`);
}

void main();
