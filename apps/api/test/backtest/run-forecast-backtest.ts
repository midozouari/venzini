// Prints the P5-T2 and P5-T3 backtest as Markdown (pnpm --filter @venzini/api backtest:forecast). The numbers go
// into docs/forecast-backtest.md by hand, with the points that flatter them.
import { holidayDays, holidayFactor } from '../../src/forecast/engine/stat/factors';
import { FC_STAT_1_0_0 } from '../../src/forecast/engine/stat/fc-stat.params';
import { forecastSeries } from '../../src/forecast/engine/stat/sales-series';
import { statisticalForecast } from '../../src/forecast/engine/stat/statistical-engine';
import { addDays } from '../../src/forecast/engine/stat/days';
import {
  inputFor,
  loadSampleData,
  METHOD_ORDER,
  METHODS,
  metrics,
  runBacktest,
  uncertainReasons,
  VARIANTS,
  type Backtest,
  type ForecastRecord,
  type Method,
  type NewStationPoint,
  type Point,
  type SampleData,
  type UncertainReason,
  type Variant,
} from './forecast-backtest';

const BLOCKS = 52;
const ORDER: Variant[] = ['A', 'B', 'C', 'D'];
const f1 = (n: number) => (Number.isNaN(n) ? '–' : n.toFixed(1));
const signed = (n: number) => (Number.isNaN(n) ? '–' : `${n >= 0 ? '+' : ''}${n.toFixed(1)}`);
const pct = (part: number, whole: number) => (whole === 0 ? '–' : `${f1((100 * part) / whole)}%`);
const REASONS: UncertainReason[] = [
  'variation',
  'missing weather',
  'missing sales days',
  'short history',
];

function table(title: string, points: Point[]): string {
  const groups: [string, Point[]][] = [
    ['All days', points],
    ['Holidays', points.filter((p) => p.holiday)],
    ['Holiday eves', points.filter((p) => p.eve)],
    ['Ramadan', points.filter((p) => p.ramadan)],
    ...[...new Set(points.map((p) => p.fuel))]
      .sort((a, b) => a.localeCompare(b))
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
  const f = statisticalForecast(input);
  const r = f.demand;
  const days = r.daily.map((d, i) => {
    const out = f.result.daily[i];
    const v = f.variation[i];
    const weather = d.weather.available
      ? `${d.weather.condition} ${d.weather.temp_c} °C`
      : 'missing';
    const multipliers = Object.values(d.multipliers)
      .map((m) => m.toFixed(3))
      .join(' | ');
    return `| ${d.date} | ${Math.round(d.baselineLitres)} | ${multipliers} | ${weather} | ${d.litres} | ${d.baselineValues} | ${v?.cv.toFixed(3)} (${v?.source}${v?.peers ? `: a ${v.peers.a.toFixed(3)}, b ${v.peers.b.toFixed(3)}` : ''}) | ${out?.confidence}% | ${out?.bandLow}–${out?.bandHigh} |`;
  });
  const reasons = uncertainReasons(f);
  return [
    `### ${stationId} ${fuel}, reference date ${input.referenceDate}`,
    '',
    `Baseline: ${r.baseline}${r.similar ? ` (${r.similar.scope}: ${r.similar.stationIds.join(', ')})` : ''}; degraded: ${r.degraded}; missing sales days in the last 28: ${Math.round(f.gapShare * 28)} (g = ${f1(100 * f.gapShare)}%).`,
    '',
    `Overall confidence ${f.result.overallConfidence}%; uncertain: ${f.result.uncertain}${reasons.length ? ` (${reasons.join(', ')})` : ''}.`,
    '',
    '| Day | Baseline L | Season | Weather | Event | Calendar | Orders | Weather input | Litres | n | cv | Confidence | 80% band L |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |',
    ...days,
    '',
    '```json',
    JSON.stringify(f.result, null, 2),
    '```',
    '',
  ].join('\n');
}

type Band = { low: number; high: number };
const inBand = (actual: number, b: Band) => actual >= b.low && actual <= b.high;
const inside = (p: Point, m: Method) => inBand(p.actual, p.alg02[m]);
const DAYS = [1, 2, 3, 4, 5, 6, 7];

/** A year of blocks: block 1 is the latest week. */
interface Year {
  label: string;
  from: number;
  to: number;
}

function yearLabel(data: SampleData, label: string, from: number, to: number): Year {
  const first = addDays(data.referenceDate, -7 * to + 1);
  const last = addDays(data.referenceDate, -7 * from + 7);
  return { label: `${label} (blocks ${from}–${to}, ${first} to ${last})`, from, to };
}

const inYear = (y: Year) => (x: { block: number }) => x.block >= y.from && x.block <= y.to;

/** ALG-02: the share of actual sales inside the 80% band, per method, overall and per horizon day. */
function coverageTable(points: Point[]): string {
  const groups: [string, Point[]][] = [
    ['All days', points],
    ...DAYS.map((d): [string, Point[]] => [`Day ${d}`, points.filter((p) => p.day === d)]),
  ];
  const rows = groups.map(([label, pts]) => {
    const cells = METHOD_ORDER.map((m) => pct(pts.filter((p) => inside(p, m)).length, pts.length));
    const below = pts.filter((p) => p.actual < p.alg02.S1.low).length;
    const above = pts.filter((p) => p.actual > p.alg02.S1.high).length;
    return `| ${label} | ${pts.length} | ${cells.join(' | ')} | ${pct(below, pts.length)} | ${pct(above, pts.length)} |`;
  });
  return [
    '| Days | n | S0 in band | S1 in band | S2 in band | S1 below | S1 above |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows,
    '',
  ].join('\n');
}

/** The decision rule fixed before the results: overall 75–85% and every day at least 75%. */
function decision(points: Point[], m: Method): string {
  const share = (pts: Point[]) => (100 * pts.filter((p) => inside(p, m)).length) / pts.length;
  const overall = share(points);
  const days = DAYS.map((d) => share(points.filter((p) => p.day === d)));
  const lowest = Math.min(...days);
  const pass = overall >= 75 && overall <= 85 && lowest >= 75;
  return `${m}: overall ${f1(overall)}% (75–85%: ${overall >= 75 && overall <= 85 ? 'yes' : 'no'}), lowest day ${f1(lowest)}% (≥ 75%: ${lowest >= 75 ? 'yes' : 'no'}) → **${pass ? 'passes' : 'fails'}**`;
}

/** ALG-02: how many forecasts are flagged uncertain, and why, per method. */
function uncertainTable(forecasts: ForecastRecord[]): string {
  const rows = METHOD_ORDER.map((m) => {
    const list = forecasts.filter((f) => f.method === m);
    const flagged = list.filter((f) => f.uncertain);
    const counts = REASONS.map((r) => {
      const all = flagged.filter((f) => f.reasons.includes(r)).length;
      const only = flagged.filter((f) => f.reasons.length === 1 && f.reasons[0] === r).length;
      return `${all} (${only})`;
    });
    const fallback = list.filter((f) => f.cvFallbackDays > 0).length;
    return `| ${m} | ${list.length} | ${flagged.length} (${pct(flagged.length, list.length)}) | ${counts.join(' | ')} | ${fallback} |`;
  });
  return [
    `| Method | Forecasts | Uncertain | ${REASONS.map((r) => `${r} (only)`).join(' | ')} | cv fallback |`,
    `| --- | ---: | ---: | ${REASONS.map(() => '---:').join(' | ')} | ---: |`,
    ...rows,
    '',
  ].join('\n');
}

/** Is the confidence meaningful? The real error and coverage of the days in each confidence group. */
function confidenceTable(points: Point[]): string {
  const groups: [string, (c: number) => boolean][] = [
    ['Below 70%', (c) => c < 70],
    ['70–79%', (c) => c >= 70 && c < 80],
    ['80% and above', (c) => c >= 80],
    ['of which 80–84%', (c) => c >= 80 && c < 85],
    ['of which 85–89%', (c) => c >= 85 && c < 90],
    ['of which 90% and above', (c) => c >= 90],
  ];
  const rows = groups.map(([label, keep]) => {
    const cells = METHOD_ORDER.map((m) => {
      const pts = points.filter((p) => keep(p.alg02[m].confidence));
      return `${pts.length} | ${f1(metrics(pts, 'C').mape)}% | ${pct(pts.filter((p) => inside(p, m)).length, pts.length)}`;
    });
    return `| ${label} | ${cells.join(' | ')} |`;
  });
  return [
    `| Day confidence | ${METHOD_ORDER.map((m) => `${m} n | ${m} MAPE | ${m} in band`).join(' | ')} |`,
    `| --- | ${METHOD_ORDER.map(() => '---: | ---: | ---:').join(' | ')} |`,
    ...rows,
    '',
  ].join('\n');
}

/** The new-station experiment: litres error from similar stations, and each method's band coverage. */
function newStationTable(list: NewStationPoint[]): string {
  const err = (pts: NewStationPoint[], pick: (p: NewStationPoint) => number) => {
    const mape =
      (100 * pts.reduce((s, p) => s + Math.abs(pick(p) - p.actual) / p.actual, 0)) / pts.length;
    const sold = pts.reduce((s, p) => s + p.actual, 0);
    const bias = (100 * pts.reduce((s, p) => s + pick(p) - p.actual, 0)) / sold;
    return `${f1(mape)}% | ${signed(bias)}%`;
  };
  const groups: [string, NewStationPoint[]][] = [
    ['All days', list],
    ...DAYS.map((d): [string, NewStationPoint[]] => [`Day ${d}`, list.filter((p) => p.day === d)]),
  ];
  const rows = groups.map(([label, pts]) => {
    const cover = METHOD_ORDER.map((m) =>
      pct(pts.filter((p) => inBand(p.actual, p.alg02[m])).length, pts.length),
    );
    return `| ${label} | ${pts.length} | ${err(pts, (p) => p.own)} | ${err(pts, (p) => p.litres)} | ${cover.join(' | ')} |`;
  });
  return [
    '| Days | n | Own history MAPE | Own bias | New station MAPE | New station bias | S0 in band | S1 in band | S2 in band |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows,
    '',
  ].join('\n');
}

/** How much the noise differs between tanks: S1 cv per tank against its real error. */
function tankNoise(forecasts: ForecastRecord[], points: Point[]): string {
  const tanks = [...new Set(points.map((p) => `${p.stationId} ${p.fuel}`))].sort((a, b) =>
    a.localeCompare(b),
  );
  const rows = tanks.flatMap((t) => {
    const f = forecasts.filter((x) => x.method === 'S1' && `${x.stationId} ${x.fuel}` === t);
    const pts = points.filter((p) => `${p.stationId} ${p.fuel}` === t);
    if (f.length === 0 || pts.length < 50) return [];
    return [{ t, cv: f.reduce((s, x) => s + x.cv, 0) / f.length, mape: metrics(pts, 'C').mape }];
  });
  const sorted = (v: number[]) => [...v].sort((x, y) => x - y);
  const range = (v: number[], fmt: (n: number) => string) => {
    const s = sorted(v);
    return `min ${fmt(s[0]!)}, median ${fmt(s[Math.floor(s.length / 2)]!)}, max ${fmt(s.at(-1)!)}`;
  };
  const cvs = rows.map((r) => r.cv);
  const mapes = rows.map((r) => r.mape);
  const mx = cvs.reduce((a, b) => a + b, 0) / cvs.length;
  const my = mapes.reduce((a, b) => a + b, 0) / mapes.length;
  const cov = rows.reduce((s, r) => s + (r.cv - mx) * (r.mape - my), 0);
  const sx = Math.sqrt(rows.reduce((s, r) => s + (r.cv - mx) ** 2, 0));
  const sy = Math.sqrt(rows.reduce((s, r) => s + (r.mape - my) ** 2, 0));
  return [
    `Tanks with an own forecast (${rows.length}): mean S1 cv per tank ${range(cvs, (n) => n.toFixed(3))}; MAPE per tank ${range(mapes, (n) => `${f1(n)}%`)}; correlation between them ${(cov / (sx * sy)).toFixed(2)}.`,
    '',
  ].join('\n');
}

function yearSection(y: Year, run: Backtest): string {
  const points = run.points.filter(inYear(y));
  const forecasts = run.forecasts.filter(inYear(y));
  return [
    `### ${y.label}`,
    '',
    '#### 80% band coverage',
    '',
    coverageTable(points),
    ...METHOD_ORDER.map((m) => `- ${decision(points, m)}`),
    '',
    '#### Uncertain forecasts',
    '',
    uncertainTable(forecasts),
    '#### Error per confidence group',
    '',
    confidenceTable(points),
    '#### New-station experiment',
    '',
    newStationTable(run.newStation.filter(inYear(y))),
    '#### Noise per tank',
    '',
    tankNoise(forecasts, points),
  ].join('\n');
}

/** The 40 forecasts of the demo week: confidence and the reasons of the uncertain ones (S1). */
function demoWeek(data: SampleData): string {
  const rows: string[] = [];
  let uncertain = 0;
  let total = 0;
  for (const s of data.stations) {
    for (const fuel of data.fuels) {
      const input = inputFor(data, s.id, fuel, data.referenceDate);
      if (!input) continue;
      const f = statisticalForecast(input);
      total += 1;
      if (f.result.uncertain) uncertain += 1;
      const lowest = f.result.daily.find((d) => d.confidence === f.result.overallConfidence);
      rows.push(
        `| ${s.id} ${fuel} | ${f.result.baseline} | ${f.variation[0]?.cv.toFixed(3)} | ${f.result.daily.map((d) => d.confidence).join(', ')} | ${f.result.overallConfidence}% (${lowest?.date}) | ${f.result.uncertain ? 'yes' : 'no'} | ${uncertainReasons(f).join(', ') || '–'} |`,
      );
    }
  }
  return [
    `### Demo week (reference date ${data.referenceDate}, S1): ${uncertain} of ${total} forecasts uncertain`,
    '',
    '| Series | Baseline | cv | Day confidence 1–7 | Overall (lowest day) | Uncertain | Reasons |',
    '| --- | --- | ---: | --- | --- | --- | --- |',
    ...rows,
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
const run = runBacktest(data, 2 * BLOCKS);
const points = run.points.filter((p) => p.block <= BLOCKS);
const earlier = yearLabel(data, 'Earlier year', BLOCKS + 1, 2 * BLOCKS);
const latest = yearLabel(data, 'Latest year', 1, BLOCKS);
const last4 = run.points.filter((p) => p.block <= 4);
const out = [
  `## Backtest (${BLOCKS} rolling weekly blocks up to ${data.referenceDate})`,
  '',
  ...ORDER.map((v) => `- **${v}**: ${VARIANTS[v]}`),
  '',
  table(`Last ${BLOCKS} weeks`, points),
  table('Last 4 weeks', last4),
  holidaySummary(data),
  '',
  '## Confidence and band (ALG-02): S0, S1, S2',
  '',
  ...METHOD_ORDER.map((m) => `- **${m}**: ${METHODS[m]}`),
  '',
  yearSection(earlier, run),
  yearSection(latest, run),
  `Last 4 weeks in band: ${METHOD_ORDER.map((m) => `${m} ${pct(last4.filter((p) => inside(p, m)).length, last4.length)}`).join(', ')} (n ${last4.length}).`,
  '',
  demoWeek(data),
  '## Forecasts for the demo week (S1)',
  '',
  showForecast(data, 'ST014', 'P95'),
  showForecast(data, 'ST020', 'P95'),
];
process.stdout.write(`${out.join('\n')}\n`);
