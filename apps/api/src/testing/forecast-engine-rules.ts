// The rules every ForecastEngine must keep, whatever its method (P5-T1). Test code only: src/testing is
// left out of the build (tsconfig.build.json) and of coverage (vitest.config.ts). P5-T2 runs it on the
// statistical engine, Phase 9 on the trained model.
import {
  FORECAST_DAYS,
  hasShortHistory,
  isUncertain,
  SALES_WINDOW_DAYS,
  SIMILAR_STATIONS_CONFIDENCE_CAP_PCT,
} from '@venzini/contracts';
import { dayRange, fromDbDate, toDbDate } from '../data/dates';
import {
  UNCERTAIN_REASON_ORDER,
  type ForecastEngine,
  type ForecastInput,
  type ForecastResult,
} from '../forecast/engine/forecast-engine';

/** TBL-17: model_version is varchar(20). */
const MODEL_VERSION_MAX = 20;

const addDays = (day: string, n: number) =>
  fromDbDate(new Date(toDbDate(day).getTime() + n * 86_400_000));
const isWhole = (n: number) => Number.isInteger(n);

/** Days with a sales record in the 28 days up to the reference date (FR-83). */
export function salesDaysInWindow(input: ForecastInput): number {
  const from = addDays(input.referenceDate, -(SALES_WINDOW_DAYS - 1));
  return new Set(
    input.sales.filter((s) => s.date >= from && s.date <= input.referenceDate).map((s) => s.date),
  ).size;
}

type Check = (
  engine: Pick<ForecastEngine, 'modelVersion'>,
  input: ForecastInput,
  result: ForecastResult,
) => string[];

/** Each broken rule if its condition holds. */
const when = (pairs: [boolean, string][]) => pairs.filter(([bad]) => bad).map(([, rule]) => rule);

/** AI-18, TBL-17: the engine's own version, 1 to 20 characters. */
const versionRules: Check = (engine, _input, r) =>
  when([
    [r.modelVersion !== engine.modelVersion, 'AI-18: modelVersion differs from the engine'],
    [
      r.modelVersion.length === 0 || r.modelVersion.length > MODEL_VERSION_MAX,
      'TBL-17: modelVersion must be 1 to 20 characters',
    ],
  ]);

/** FR-18: exactly 7 days, reference date + 1 to + 7. */
const horizonRules: Check = (_engine, input, r) => {
  const expected = dayRange(
    addDays(input.referenceDate, 1),
    addDays(input.referenceDate, FORECAST_DAYS),
  );
  return when([
    [r.daily.length !== FORECAST_DAYS, 'FR-18: exactly 7 days'],
    [
      r.daily.map((d) => d.date).join() !== expected.join(),
      'FR-18: days are reference date + 1 to + 7, in order',
    ],
  ]);
};

/** FR-18, FR-21, ALG-02: whole values in range, and the band around the litres. */
const dayValueRules: Check = (_engine, _input, r) =>
  r.daily.flatMap((d) =>
    when([
      [!isWhole(d.litres) || d.litres < 0, `FR-18: ${d.date} litres whole and ≥ 0`],
      [
        !isWhole(d.confidence) || d.confidence < 0 || d.confidence > 100,
        `FR-21: ${d.date} confidence whole, 0 to 100`,
      ],
      [!isWhole(d.bandLow) || !isWhole(d.bandHigh), `ALG-02: ${d.date} band in whole litres`],
      [
        !(d.bandLow >= 0 && d.bandLow <= d.litres && d.litres <= d.bandHigh),
        `ALG-02: ${d.date} band must hold 0 ≤ low ≤ litres ≤ high`,
      ],
    ]),
  );

/** AI-20: missing weather is named on exactly the days it is missing; nothing else is ever "missing". */
const missingInputRules: Check = (_engine, input, r) => {
  const noWeather = new Set(input.weather.filter((w) => !w.available).map((w) => w.date));
  return r.daily
    .filter((d) => d.missingInputs.includes('weather') !== noWeather.has(d.date))
    .map((d) => `AI-20: ${d.date} missing weather named only when the input says so`);
};

/** FR-21, BR-27: overall = lowest day; uncertain exactly below 70%. */
const confidenceRules: Check = (_engine, _input, r) =>
  when([
    [
      r.daily.length > 0 && r.overallConfidence !== Math.min(...r.daily.map((d) => d.confidence)),
      'FR-21: overall confidence is the lowest daily confidence',
    ],
    [
      r.uncertain !== isUncertain(r.overallConfidence),
      'BR-27: uncertain exactly when overall confidence is below 70%',
    ],
  ]);

/** FR-83: similar stations exactly for a short history, and then never above 60%. */
const shortHistoryRules: Check = (_engine, input, r) => {
  const similar = r.baseline === 'similar_stations';
  return when([
    [
      similar !== hasShortHistory(salesDaysInWindow(input)),
      'FR-83: similar_stations baseline exactly when fewer than 14 of 28 days have sales',
    ],
    [
      similar && r.daily.some((d) => d.confidence > SIMILAR_STATIONS_CONFIDENCE_CAP_PCT),
      'FR-83: similar-stations confidence is capped at 60%',
    ],
  ]);
};

/** FR-22: each factor at most once. */
const factorRules: Check = (_engine, _input, r) => {
  const names = r.factors.map((f) => f.factor);
  return when([[new Set(names).size !== names.length, 'FR-22: each factor at most once']]);
};

/** P5-T4: an uncertain forecast says why; reasons exactly when uncertain, each once, in the fixed order. */
const reasonRules: Check = (_engine, _input, r) => {
  const reasons = r.confidenceNotes.reasons;
  const ordered = UNCERTAIN_REASON_ORDER.filter((x) => reasons.includes(x));
  return when([
    [
      reasons.length > 0 !== r.uncertain,
      'BR-27: uncertain reasons are present exactly when the forecast is uncertain',
    ],
    [reasons.join() !== ordered.join(), 'BR-27: uncertain reasons each once, in the fixed order'],
  ]);
};

const CHECKS: Check[] = [
  versionRules,
  horizonRules,
  dayValueRules,
  missingInputRules,
  confidenceRules,
  shortHistoryRules,
  factorRules,
  reasonRules,
];

/** Each broken rule as one sentence naming its ID; empty when the result keeps every rule. */
export function forecastRuleViolations(
  engine: Pick<ForecastEngine, 'modelVersion'>,
  input: ForecastInput,
  result: ForecastResult,
): string[] {
  return CHECKS.flatMap((check) => check(engine, input, result));
}
