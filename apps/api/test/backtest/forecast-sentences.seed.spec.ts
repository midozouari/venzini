// P5-T4 TC-AI-04b on the seeded data: every sentence of every forecast is one fixed template of the
// catalogue (ALG-08) whose every blank (number, name, date) exists in the forecast's input or result.
// All 40 station–fuel series at the default reference date, 02 Nov 2026, and the same series on each
// Monday of the year before it, so the sentences hold for other weeks too (holidays, events, a week that
// moves into another month). Reads the seed's tables, never the generator's truth.
import { displayDay, formatLitres, stockout, TEMPLATES, type TemplateId } from '@venzini/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ForecastInput, ForecastResult } from '../../src/forecast/engine/forecast-engine';
import { addDays } from '../../src/forecast/engine/stat/days';
import { statisticalForecast } from '../../src/forecast/engine/stat/statistical-engine';
import { explainForecast, tankLevelFactor } from '../../src/explanation/forecast-explanations';
import { ChoosingForecastEngine } from '../../src/forecast/engine/auto/choosing-engine';
import { inputAt } from '../../src/forecast/engine/auto/past-input';
import { mlFacts, mlForecast, mlWeek } from '../../src/forecast/engine/ml/ml-forecast';
import { TUNISIA } from '../../src/forecast/engine/ml/ml-inputs';
import { loadModel } from '../../src/forecast/model/load-model';
import { productionInput } from '../ai/production-input';
import { inputFor, loadSampleData, type SampleData } from './forecast-backtest';

const FUEL_NAMES: Record<string, string> = { P95: 'Petrol 95', DIESEL: 'Diesel' };
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The shape of the typed blanks, so a sentence splits into its blanks one way only. */
const BLANK_SHAPES: Record<string, string> = {
  date: String.raw`\d{2} [A-Z][a-z]{2} \d{4}`,
  pct: String.raw`\d+(?:\.\d+)?%`,
  spread: String.raw`\d+%`,
  days: String.raw`\d+`,
  temp: String.raw`-?\d+(?:\.\d+)?`,
  litres: String.raw`[\d,]+ L`,
  raises_lowers: 'raises|lowers',
  higher_lower: 'higher|lower',
  above_below: 'above|below',
};

/** Each forecast-factor template as a regular expression with one named group per blank. */
const PATTERNS = (Object.keys(TEMPLATES) as TemplateId[])
  .filter((id) => id.startsWith('TPL-FC-'))
  .map((id) => {
    const source = TEMPLATES[id]
      .split(/(\{\w+\})/)
      .map((part) => {
        const blank = /^\{(\w+)\}$/.exec(part);
        if (!blank) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return `(?<${blank[1]}>${BLANK_SHAPES[blank[1]!] ?? '.+?'})`;
      })
      .join('');
    return { id, pattern: new RegExp(`^${source}$`) };
  });

/**
 * The templates a sentence can be read as, with their blank values. Two fixed texts can match the same
 * sentence (a weather sentence also reads as TPL-FC-05 with the holiday "Rainy weather (14 °C)"), so the
 * check below keeps the readings whose every blank is allowed and needs exactly one.
 */
function readings(sentence: string): { id: TemplateId; blanks: Record<string, string> }[] {
  return PATTERNS.flatMap(({ id, pattern }) => {
    const m = pattern.exec(sentence);
    return m ? [{ id, blanks: { ...m.groups } }] : [];
  });
}

/** The percentages one factor gives its sentence. */
function factorPercents(f: ForecastResult['factors'][number]): number[] {
  switch (f.factor) {
    case 'seasonality':
      if ('byModel' in f) return [f.impactPct];
      return f.change ? [f.indexPct, f.change.usualPct] : [f.indexPct];
    case 'weather':
      return f.strongest ? [f.strongest.effectPct] : [];
    case 'calendar':
      if (f.holiday) return [f.holiday.effectPct];
      return 'byModel' in f ? [f.impactPct] : [];
    default:
      return [];
  }
}

/** The percentages in the input and the result, without their sign. */
function percentsOf(input: ForecastInput, result: ForecastResult): Set<string> {
  const values = [
    result.overallConfidence,
    result.confidenceNotes.variationPct,
    ...result.factors.flatMap(factorPercents),
    ...input.events.map((e) => e.impact_pct),
  ];
  return new Set(values.map((p) => `${Math.abs(p)}%`));
}

/** The litres in the result (the day-1 baseline) and the tank level. */
function litresOf(result: ForecastResult, levelL: number | null): Set<string> {
  const litres = result.factors.flatMap((f) =>
    f.factor === 'recent_sales' ? [formatLitres(f.averageLitres)] : [],
  );
  return new Set(levelL === null ? litres : [...litres, formatLitres(levelL)]);
}

const monthOfDay = (day: string) => MONTHS[Number(day.slice(5, 7)) - 1]!;

/** What each kind of blank may be, from the input and the result only. */
function allowed(input: ForecastInput, result: ForecastResult, levelL: number | null) {
  const dates = new Set(result.daily.map((d) => displayDay(d.date)));
  const months = new Set([input.referenceDate, ...result.daily.map((d) => d.date)].map(monthOfDay));
  const litres = litresOf(result, levelL);
  const weatherDays = input.weather.filter((w) => !w.available).length;
  const salesDays = new Set(input.sales.map((s) => s.date));
  const missingSales = Array.from({ length: 28 }, (_, i) =>
    addDays(input.referenceDate, -i),
  ).filter((d) => !salesDays.has(d)).length;
  const temps = new Set(input.weather.flatMap((w) => (w.available ? [String(w.temp_c)] : [])));
  return {
    pct: percentsOf(input, result),
    spread: new Set([`${result.confidenceNotes.variationPct}%`]),
    days: new Set([String(weatherDays), String(missingSales)]),
    date: dates,
    month: months,
    ref_month: months,
    weekday: new Set(
      result.daily.map((d) => WEEKDAYS[new Date(`${d.date}T00:00:00Z`).getUTCDay()]!),
    ),
    litres,
    fuel: new Set([FUEL_NAMES[input.fuelTypeId]!]),
    station: new Set([input.stationId]),
    event: new Set(input.events.map((e) => e.name)),
    holiday: new Set(input.calendar.filter((c) => c.holiday).map((c) => c.name)),
    temp: temps,
    condition: new Set(['Hot', 'Rainy', 'Hot and rainy', 'Sunny', 'Cloudy']),
    raises_lowers: new Set(['raises', 'lowers']),
    higher_lower: new Set(['higher', 'lower']),
    above_below: new Set(['above', 'below']),
    missing_input: new Set(['weather data']),
  } as Record<string, Set<string>>;
}

interface Case {
  input: ForecastInput;
  levelL: number | null;
}

/** Every sentence of one forecast, checked; the template IDs used. */
function check({ input, levelL }: Case, result = statisticalForecast(input).result): TemplateId[] {
  const text = explainForecast({
    stationId: input.stationId,
    fuelName: FUEL_NAMES[input.fuelTypeId]!,
    result,
  });
  const sentences = [
    ...text.factors.map((f) => f.explanation),
    tankLevelFactor(levelL, result.daily, input.stationId).explanation,
    ...(text.uncertainReason ? [text.uncertainReason] : []),
    ...(text.baselineNote ? [text.baselineNote] : []),
  ];
  expect(text.uncertainReason !== null, input.stationId).toBe(result.uncertain);
  const ok = allowed(input, result, levelL);
  return sentences.map((sentence) => {
    expect(sentence.split(/\s+/).length, sentence).toBeLessThan(25);
    const valid = readings(sentence).filter(({ blanks }) =>
      Object.entries(blanks).every(([name, value]) => ok[name]?.has(value)),
    );
    const where = `${input.stationId} ${input.fuelTypeId} ${input.referenceDate}: "${sentence}"`;
    expect(
      valid.map((r) => r.id),
      where,
    ).toHaveLength(1);
    const id = valid[0]!.id;
    return id;
  });
}

let data: SampleData;
let levels: Map<string, number | null>;

beforeAll(async () => {
  data = loadSampleData();
  const { buildDataset } = await import('@venzini/sample-data/dataset');
  levels = new Map(
    buildDataset().dataset.tank.map((t) => [
      `${t.station_id}|${t.fuel_type_id}`,
      t.current_level_l,
    ]),
  );
}, 60_000);

const casesAt = (ref: string): Case[] =>
  data.stations.flatMap((s) =>
    data.fuels.flatMap((fuel) => {
      const input = inputFor(data, s.id, fuel, ref);
      return input ? [{ input, levelL: levels.get(`${s.id}|${fuel}`) ?? null }] : [];
    }),
  );

describe('TC-AI-04b: every blank of every sentence comes from the input or the result', () => {
  it('all 40 series at 02 Nov 2026', () => {
    const cases = casesAt(data.referenceDate);
    expect(cases).toHaveLength(40);
    for (const c of cases) check(c);
  });

  it('the same series on each Monday of the year before, with the templates each case needs', () => {
    const used = new Set<TemplateId>();
    for (let week = 1; week <= 52; week++) {
      const ref = addDays(data.referenceDate, -7 * week);
      for (const c of casesAt(ref)) for (const id of check(c)) used.add(id);
    }
    // The seed's year has holidays (which lower demand), events up and down, weeks that move into the
    // next month, missing weather and short histories.
    expect([...used].sort((a, b) => a.localeCompare(b))).toEqual(
      expect.arrayContaining([
        'TPL-FC-01',
        'TPL-FC-04',
        'TPL-FC-05',
        'TPL-FC-07',
        'TPL-FC-08',
        'TPL-FC-09',
        'TPL-FC-11',
        'TPL-FC-12',
        'TPL-FC-15',
        'TPL-FC-16',
        'TPL-FC-21',
        'TPL-FC-23',
        'TPL-FC-24',
        'TPL-FC-26',
      ]),
    );
  }, 120_000);

  it('the trained model: every series it can forecast, at 02 Nov 2026 and on the 52 Mondays before', () => {
    const model = loadModel();
    const engine = new ChoosingForecastEngine(model);
    /** The model's forecast and its input, or null when a day of its 28 has no sales. */
    const modelCase = (stationId: string, fuel: string, ref: string) => {
      const input = productionInput(data, stationId, fuel, ref, engine);
      const days = input && mlWeek(mlFacts(input, TUNISIA), input.events, ref);
      if (!input || !days) return null;
      const formula = statisticalForecast(inputAt(input, ref, 393)).result;
      const levelL = levels.get(`${stationId}|${fuel}`) ?? null;
      return { input, levelL, result: mlForecast(input, model, days, 0, formula) };
    };
    const used = new Set<TemplateId>();
    let forecasts = 0;
    for (let week = 0; week <= 52; week++) {
      const ref = addDays(data.referenceDate, -7 * week);
      for (const s of data.stations)
        for (const fuel of data.fuels) {
          const c = modelCase(s.id, fuel, ref);
          if (!c) continue;
          for (const id of check(c, c.result)) used.add(id);
          forecasts += 1;
        }
    }
    expect(forecasts).toBeGreaterThan(1000);
    // The sentences of the formula that would be false for the model: hot or rainy days, monthly indexes,
    // past holidays, the 28-day mean.
    for (const id of ['03', '13', '15', '16', '17', '18', '19', '22', '27', '29'])
      expect(used, id).not.toContain(`TPL-FC-${id}`);
    for (const id of ['01', '04', '05', '21', '23', '24', '31', '33', '34', '38'])
      expect(used, id).toContain(`TPL-FC-${id}`);
  }, 120_000);

  it('the run-out date of the tank level factor is the Eq. 13 day of the forecast litres', () => {
    for (const { input, levelL } of casesAt(data.referenceDate)) {
      if (levelL === null || levelL <= 0) continue;
      const { result } = statisticalForecast(input);
      const out = stockout(
        levelL,
        result.daily.map((d) => d.litres),
      );
      const sentence = tankLevelFactor(levelL, result.daily, input.stationId).explanation;
      const day = out ? result.daily[out.day - 1]! : result.daily[6]!;
      expect(sentence).toContain(displayDay(day.date));
    }
  });
});
