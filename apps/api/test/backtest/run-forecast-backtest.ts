// Prints the P5-T2 backtest as Markdown (pnpm --filter @venzini/api backtest:forecast). The numbers go
// into docs/forecast-backtest.md by hand, with the points that flatter them.
import { forecastDemand } from '../../src/forecast/engine/stat/demand';
import { holidayDays, holidayFactor } from '../../src/forecast/engine/stat/factors';
import { FC_STAT_1_0_0 } from '../../src/forecast/engine/stat/fc-stat.params';
import { forecastSeries } from '../../src/forecast/engine/stat/sales-series';
import {
  inputFor,
  loadSampleData,
  metrics,
  runBacktest,
  VARIANTS,
  type Point,
  type SampleData,
  type Variant,
} from './forecast-backtest';

const BLOCKS = 52;
const ORDER: Variant[] = ['A', 'B', 'C', 'D'];
const f1 = (n: number) => (Number.isNaN(n) ? '–' : n.toFixed(1));
const signed = (n: number) => (Number.isNaN(n) ? '–' : `${n >= 0 ? '+' : ''}${n.toFixed(1)}`);

function table(title: string, points: Point[]): string {
  const groups: [string, Point[]][] = [
    ['All days', points],
    ['Holidays', points.filter((p) => p.holiday)],
    ['Holiday eves', points.filter((p) => p.eve)],
    ['Ramadan', points.filter((p) => p.ramadan)],
    ...[...new Set(points.map((p) => p.fuel))]
      .sort()
      .map((fuel): [string, Point[]] => [`Fuel ${fuel}`, points.filter((p) => p.fuel === fuel)]),
  ];
  const head = `| Days | n | ${ORDER.map((v) => `${v} MAPE | ${v} bias`).join(' | ')} |`;
  const rule = `| --- | ---: | ${ORDER.map(() => '---: | ---:').join(' | ')} |`;
  const rows = groups.map(([label, pts]) => {
    const cells = ORDER.map((v) => {
      const m = metrics(pts, v);
      return `${f1(m.mape)}% | ${signed(m.bias)}%`;
    });
    return `| ${label} | ${pts.length} | ${cells.join(' | ')} |`;
  });
  return [`### ${title}`, '', head, rule, ...rows, ''].join('\n');
}

function showForecast(data: SampleData, stationId: string, fuel: string): string {
  const input = inputFor(data, stationId, fuel, data.referenceDate);
  if (!input) return `${stationId} ${fuel}: no tank`;
  const r = forecastDemand(input);
  const days = r.daily.map(
    (d) =>
      `| ${d.date} | ${Math.round(d.baselineLitres)} | ${Object.values(d.multipliers)
        .map((m) => m.toFixed(3))
        .join(
          ' | ',
        )} | ${d.weather.available ? `${d.weather.condition} ${d.weather.temp_c} °C` : 'missing'} | ${d.litres} |`,
  );
  return [
    `### ${stationId} ${fuel}, reference date ${input.referenceDate}`,
    '',
    `Baseline: ${r.baseline}${r.similar ? ` (${r.similar.scope}: ${r.similar.stationIds.join(', ')})` : ''}; degraded: ${r.degraded}`,
    '',
    '| Day | Baseline L | Season | Weather | Event | Calendar | Orders | Weather input | Litres |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |',
    ...days,
    '',
    '```json',
    JSON.stringify(r.factors, null, 2),
    '```',
    '',
  ].join('\n');
}

function holidaySummary(data: SampleData): string {
  const values: string[] = [];
  for (const s of data.stations) {
    for (const fuel of data.fuels) {
      const input = inputFor(data, s.id, fuel, data.referenceDate);
      if (!input) continue;
      const { series } = forecastSeries(input);
      const h = holidayDays(input.calendar);
      const m = holidayFactor(series, h, h, data.referenceDate, FC_STAT_1_0_0);
      values.push(m.available ? m.value.toFixed(3) : 'n/a');
    }
  }
  const nums = values.filter((v) => v !== 'n/a').map(Number);
  return `Estimated holiday factor on ${data.referenceDate} (C): ${nums.length} of ${values.length} series, min ${Math.min(...nums).toFixed(3)}, mean ${(nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(3)}, max ${Math.max(...nums).toFixed(3)}.`;
}

const data = loadSampleData();
const points = runBacktest(data, BLOCKS);
const out = [
  `## Backtest (${BLOCKS} rolling weekly blocks up to ${data.referenceDate})`,
  '',
  ...ORDER.map((v) => `- **${v}**: ${VARIANTS[v]}`),
  '',
  table(`Last ${BLOCKS} weeks`, points),
  table(
    'Last 4 weeks',
    points.filter((p) => p.block <= 4),
  ),
  holidaySummary(data),
  '',
  '## Forecasts for the demo week',
  '',
  showForecast(data, 'ST014', 'P95'),
  showForecast(data, 'ST020', 'P95'),
];
process.stdout.write(`${out.join('\n')}\n`);
