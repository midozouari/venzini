// fc-auto-1.0.0 (P9-T5): formula or model for one tank, from its own last 56 days. The model here is a small
// tree made for the test, so the errors are known exactly.
import { describe, expect, it } from 'vitest';
import { forecastRuleViolations } from '../../../testing/forecast-engine-rules';
import { dailySales, forecastInput, plainWeek } from '../../../testing/forecast-input';
import { loadModel } from '../../model/load-model';
import type { ForecastInput } from '../forecast-engine';
import { ML_INPUTS } from '../ml/ml-inputs';
import { buildModel, type MlModel } from '../ml/ml-model';
import { addDays } from '../../../data/dates';
import { daysEndingOn } from '../stat/days';
import { statisticalForecast, StatisticalForecastEngine } from '../stat/statistical-engine';
import { choose, modelIsBetter, wideningOf } from './choice';
import { autoForecast, ChoosingForecastEngine } from './choosing-engine';
import { TUNISIA } from '../ml/ml-inputs';
import { inputAt } from './past-input';

const REF = '2026-11-02';
const FIRST = addDays(REF, -448);

/** A model that always answers `middle`, with a range of ±`half`. */
const constantModel = (middle: number, half = 0): MlModel => {
  const leaf = (value: number) => [
    { feature: [], threshold: [], type: [], left: [], right: [], value: [value] },
  ];
  return buildModel({
    version: 'test',
    inputs: ML_INPUTS,
    rangeAdjustment: 0,
    low: leaf(middle - half),
    middle: leaf(middle),
    high: leaf(middle + half),
  });
};

/**
 * 1,000 L a day, but 60 days ago a day of 1,900 L and the next of 100 L. The formula repeats both on the same
 * weekdays for four weeks; the average of 28 days, which `constantModel(1)` answers, does not move.
 */
const swing = (day: string) => {
  if (day === addDays(REF, -60)) return 1900;
  return day === addDays(REF, -59) ? 100 : 1000;
};

const input = (over: Partial<ForecastInput> = {}): ForecastInput =>
  forecastInput({
    sales: dailySales(FIRST, REF, swing),
    pastWeather: daysEndingOn(REF, 84).map((date) => ({ ...plainWeek(REF)[0]!, date })),
    ...over,
  });

describe('the rule of the choice', () => {
  it('needs an error of at most 0.9 × the formula; equal errors keep the formula', () => {
    expect(modelIsBetter(10, 5)).toBe(true); // clearly better
    expect(modelIsBetter(10, 9)).toBe(true); // exactly 10% lower
    expect(modelIsBetter(10, 9.01)).toBe(false); // a little better
    expect(modelIsBetter(10, 10)).toBe(false); // equal
    expect(modelIsBetter(10, 12)).toBe(false); // worse
    expect(modelIsBetter(0, 0)).toBe(false); // both perfect
  });

  const choiceWith = (model: MlModel, over: Partial<ForecastInput> = {}) =>
    choose(input(over), model, TUNISIA);

  it('uses the model where it was clearly better, the formula where it was worse', () => {
    const better = choiceWith(constantModel(1));
    expect(better.use).toBe('model');
    const worse = choiceWith(constantModel(3));
    expect(worse).toMatchObject({ use: 'formula', why: 'not_better' });
  });

  it('the same error keeps the formula', () => {
    // Constant sales: the formula has no error, and neither has the model.
    const flat = dailySales(FIRST, REF, () => 1000);
    expect(choiceWith(constantModel(1), { sales: flat })).toEqual({
      use: 'formula',
      why: 'not_better',
      formulaMape: 0,
      modelMape: 0,
    });
  });

  it('a little better keeps the formula', () => {
    // The two unusual days cost the formula 90% + 90% on 2 of 56 days: 3.21%. The model is 3% wrong every day.
    const choice = choiceWith(constantModel(1.03));
    if (!('modelMape' in choice)) throw new Error('both must be compared here');
    expect(choice.formulaMape).toBeCloseTo(180 / 56, 9);
    expect(choice.modelMape).toBeCloseTo(3, 9);
    expect(choice).toMatchObject({ use: 'formula', why: 'not_better' });
  });

  it('always the formula with a short history, a day without sales in the last 28, or not 56 days to compare', () => {
    const model = constantModel(1);
    const without = (daysBack: number, litres: number | null = null) =>
      dailySales(FIRST, REF, (d) => (d === addDays(REF, -daysBack) ? litres : swing(d)));
    const why = (sales: ForecastInput['sales']) => {
      const choice = choiceWith(model, { sales });
      return choice.use === 'formula' ? choice.why : 'model';
    };
    expect(why(dailySales(addDays(REF, -12), REF, () => 1000))).toBe('short_history');
    expect(why(without(0))).toBe('gap');
    expect(why(without(27))).toBe('gap');
    expect(why(without(27, 0))).toBe('gap'); // a row of 0 litres is a day without sales too
    expect(why(without(28))).toBe('not_enough_days');
    expect(why(without(83))).toBe('not_enough_days');
    expect(why(without(84))).not.toBe('not_enough_days');
    expect(why(dailySales(addDays(REF, -82), REF, () => 1000))).toBe('not_enough_days');
  });
});

describe('the range of one tank', () => {
  it('is widened by the value at the 80% position, and never made narrower', () => {
    const outside = Array.from({ length: 56 }, (_, i) => (i + 1) / 100); // 0.01 … 0.56
    expect(wideningOf([...outside].reverse())).toBe(0.46); // position ceil(57 × 0.8) = 46
    expect(wideningOf(outside.map((x) => -x))).toBe(0);
    expect(wideningOf([0.2])).toBe(0.2);
  });

  it('adds the widening on both sides of the model range', () => {
    // Every second day 2% more, the others 2% less: always 0.02 from the average, 0.01 outside the range.
    const wave = (day: string) => swing(day) * (Date.parse(day) % 172_800_000 === 0 ? 1.02 : 0.98);
    const one = input({ sales: dailySales(FIRST, REF, wave) });
    const { result, choice } = autoForecast(one, constantModel(1, 0.01));
    if (choice.use !== 'model') throw new Error('the model must be chosen here');
    expect(choice.widening).toBeGreaterThan(0.0099);
    const average = one.sales.slice(-28).reduce((a, s) => a + s.litres, 0) / 28;
    for (const d of result.daily) {
      expect(d.litres).toBe(Math.round(average));
      expect(d.bandLow).toBe(Math.round(average * (1 - 0.01 - choice.widening)));
      expect(d.bandHigh).toBe(Math.round(average * (1 + 0.01 + choice.widening)));
    }
  });
});

describe('ChoosingForecastEngine (fc-auto-1.0.0)', () => {
  const forModel = input();
  const engine = new ChoosingForecastEngine(loadModel());
  const simple = new ChoosingForecastEngine(constantModel(1, 0.05));

  it('reads 449 days of sales, 84 of weather and events, and 4 more days of calendar', () => {
    expect([engine.historyDays, engine.pastFactorDays, engine.calendarDaysAhead]).toEqual([
      449, 84, 4,
    ]);
  });

  it('carries the version really used, and the formula is unchanged by one number', async () => {
    const chosen = await simple.forecast(forModel);
    expect(chosen.modelVersion).toBe('fc-ml-1.0.0');
    const kept = await new ChoosingForecastEngine(constantModel(3)).forecast(forModel);
    // What the API gave before: 393 days, no past weather.
    const before = { ...forModel, sales: forModel.sales.slice(-393), pastWeather: [] };
    expect(kept).toEqual(await new StatisticalForecastEngine().forecast(before));
    // The confidence rules are the same for both (Equations 8, 9 and 12).
    expect(chosen.daily.map((d) => d.confidence)).toEqual(kept.daily.map((d) => d.confidence));
    expect(chosen.confidenceNotes).toEqual(kept.confidenceNotes);
  });

  it('TC-MAINT-01: the common rules, with the formula, the model, missing weather and similar stations', async () => {
    const missing = { available: false, code: 'ERR-AI-02', input: 'weather' } as const;
    const peers = [
      {
        stationId: 'ST015',
        capacityL: 24_000,
        sameRegion: true,
        sales: dailySales(FIRST, REF, () => 1000),
      },
    ];
    const inputs = [
      forModel,
      { ...forModel, weather: forModel.weather.map(({ date }) => ({ date, ...missing })) },
      { ...forModel, pastWeather: [] },
      input({ sales: dailySales(addDays(REF, -9), REF, () => 1000), similarStations: peers }),
      input({ sales: dailySales(FIRST, REF, () => 0) }),
    ];
    for (const e of [engine, simple])
      for (const i of inputs) expect(forecastRuleViolations(e, i, await e.forecast(i))).toEqual([]);
  });

  it('multiplies the model by the event factor of the formula (Equation 4)', async () => {
    const day = addDays(REF, 3);
    const events = [{ date: day, name: 'Match', impact_pct: 10 }];
    const plain = await simple.forecast(forModel);
    const withEvent = await simple.forecast({ ...forModel, events });
    expect(withEvent.daily.map((d) => d.litres)).toEqual(
      plain.daily.map((d) => (d.date === day ? Math.round(d.litres * 1.1) : d.litres)),
    );
    expect(withEvent.factors.find((f) => f.factor === 'local_events')).toMatchObject({
      event: { name: 'Match', impactPct: 10 },
      impactPct: 1.4,
    });
  });

  it('nothing after the reference date changes the choice or the past forecasts', async () => {
    const later = [1, 2, 3].map((n) => ({ date: addDays(REF, n), litres: 9_999 }));
    const changed = { ...forModel, sales: [...forModel.sales, ...later] };
    expect(await engine.forecast(changed)).toEqual(await engine.forecast(forModel));
    // The weather and the events of the coming week change the forecast, never the choice.
    const hot = {
      ...forModel,
      weather: forModel.weather.map(
        (w) => ({ ...w, available: true as const, temp_c: 45 }) as never,
      ),
      events: [{ date: addDays(REF, 1), name: 'Match', impact_pct: 50 }],
    };
    const model = loadModel();
    expect(choose(hot, model, TUNISIA)).toEqual(choose(forModel, model, TUNISIA));
  });

  it('a past forecast sees only what was known on its day', () => {
    const past = inputAt(forModel, addDays(REF, -14), 393);
    expect(past.sales.at(-1)?.date).toBe(addDays(REF, -14));
    expect(past.sales).toHaveLength(393);
    expect(past.weather.map((w) => w.date)).toEqual(daysEndingOn(addDays(REF, -7), 7));
    expect(statisticalForecast(past).result.daily).toHaveLength(7);
  });

  it('gives the same output for the same input (NFR-13)', async () => {
    expect(await engine.forecast(forModel)).toEqual(await engine.forecast(forModel));
  });
});
