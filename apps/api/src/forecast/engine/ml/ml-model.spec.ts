// The trained model in TypeScript against the Python one (P9-T5): the 200 reference cases of ml/models, the
// 22 inputs of real UK rows, missing and extreme values, and LightGBM's rules for a missing value.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadModel } from '../../model/load-model';
import { daysEndingOn } from '../stat/days';
import { addDays } from '../../../data/dates';
import { type MlFacts, ML_INPUTS, mlInputs, mlWindow, toRow, TUNISIA } from './ml-inputs';
import { predictMiddle, predictRatios, putInOrder } from './ml-model';
import { buildForest, predict, type Tree } from './trees';

const ML_MODELS = join(__dirname, '../../../../../../ml/models');
const readCases = <T>(file: string) =>
  JSON.parse(readFileSync(join(ML_MODELS, file), 'utf8')) as { inputs: string[]; cases: T[] };

type Part = Record<'low' | 'middle' | 'high', number>;
const PARTS = ['low', 'middle', 'high'] as const;
const model = loadModel();

describe('fc-ml-1.0.0 gives the numbers of the Python model', () => {
  const { inputs, cases } = readCases<{ inputs: number[]; raw: Part; output: Part }>(
    'reference-cases.json',
  );

  it('reads the 22 inputs in the order of the model', () => {
    expect(model.inputs).toEqual([...ML_INPUTS]);
    expect(inputs).toEqual([...ML_INPUTS]);
  });

  it('the 200 reference cases: raw and final answers within 1e-9', () => {
    expect(cases).toHaveLength(200);
    let worst = 0;
    for (const c of cases) {
      const final = predictRatios(model, c.inputs);
      for (const part of PARTS)
        worst = Math.max(
          worst,
          Math.abs(predict(model[part], c.inputs) - c.raw[part]),
          Math.abs(final[part] - c.output[part]),
        );
      expect(predictMiddle(model, c.inputs)).toBe(final.middle);
    }
    expect(worst).toBeLessThan(1e-9);
  });
});

describe('missing and extreme values: the answers of the Python model (ml/src/edge_cases.py)', () => {
  const { inputs, cases } = readCases<{
    what: string;
    inputs: (number | null)[];
    raw: Part;
    output: Part;
  }>('edge-cases.json');

  it('has each kind of case', () => {
    expect(inputs).toEqual([...ML_INPUTS]);
    expect(cases).toHaveLength(20);
    expect(cases.some((c) => c.inputs.includes(null))).toBe(true);
  });

  it.each(cases.map((c, i) => [`${i + 1}. ${c.what}`, c] as const))('%s', (_, c) => {
    const x = c.inputs.map((v) => v ?? Number.NaN); // JSON has no NaN: null in the file
    const final = predictRatios(model, x);
    for (const part of PARTS) {
      expect(Math.abs(predict(model[part], x) - c.raw[part])).toBeLessThan(1e-9);
      expect(Math.abs(final[part] - c.output[part])).toBeLessThan(1e-9);
    }
  });
});

interface InputCase {
  nation: string;
  fuel: string;
  reference_day: string;
  sales: number[];
  temperature: number[];
  holidays: string[];
  expected: number[][];
}

describe('the 22 inputs are those of ml/src/features.py', () => {
  const { inputs, cases } = readCases<InputCase>('input-cases.json');

  const facts = (c: InputCase): MlFacts => {
    const days = daysEndingOn(addDays(c.reference_day, 7), 35);
    return {
      diesel: c.fuel === 'DIESEL',
      sales: new Map(c.sales.map((litres, i) => [days[i]!, litres])),
      temperature: new Map(c.temperature.map((t, i) => [days[i]!, t])),
      holidays: new Set(c.holidays),
      country: { ...TUNISIA, christmas: true },
    };
  };

  it('has 224 rows of the four nations, with holidays and Christmas days', () => {
    expect(inputs).toEqual([...ML_INPUTS]);
    const rows = cases.flatMap((c) => c.expected);
    expect(rows).toHaveLength(224);
    expect(new Set(cases.map((c) => c.nation)).size).toBe(4);
    for (const name of ['is_holiday', 'christmas_day', 'special_1', 'special_4', 'is_weekend'])
      expect(
        rows.some((r) => r[inputs.indexOf(name)]! > 0),
        name,
      ).toBe(true);
  });

  it.each(cases.map((c) => [`${c.nation} ${c.fuel} ${c.reference_day}`, c] as const))(
    '%s',
    (_, c) => {
      const f = facts(c);
      const window = mlWindow(f, c.reference_day)!;
      c.expected.forEach((expected, i) => {
        const row = toRow(mlInputs(f, window, i + 1));
        // 32-bit numbers: 7 digits. Python adds the days in another order, so the last digit can differ.
        ML_INPUTS.forEach((name, n) =>
          expect(Math.abs(row[n]! - expected[n]!), `day ${i + 1} ${name}`).toBeLessThan(2e-6),
        );
      });
    },
  );

  it('Venzini: no Christmas days, and only the holidays of the calendar are special', () => {
    const c = cases.find((x) => x.reference_day === '2025-12-22')!;
    const f = { ...facts(c), country: TUNISIA, holidays: new Set(['2025-12-17']) };
    const window = mlWindow(f, c.reference_day)!;
    const rows = Array.from({ length: 7 }, (_, i) => mlInputs(f, window, i + 1));
    expect(rows.every((r) => r.christmas_day === 0)).toBe(true);
    expect(rows.map((r) => r.special_1)).toEqual([0, 1, 0, 0, 0, 0, 0]); // 24 Dec: 17 Dec was a holiday
    expect(rows.map((r) => r.weekday)).toEqual([1, 2, 3, 4, 5, 6, 0]); // 23 Dec 2025 is a Tuesday
    expect(rows.map((r) => r.is_weekend)).toEqual([0, 0, 0, 0, 1, 1, 0]);
    expect(rows.map((r) => r.days_since_holiday)).toEqual([5, 5, 5, 5, 5, 5, 5]);
  });

  it('a missing temperature stays missing, and a missing sales day gives no window', () => {
    const f = facts(cases[0]!);
    const ref = cases[0]!.reference_day;
    const without = (day: string) => new Map([...f.temperature].filter(([d]) => d !== day));
    const target = { ...f, temperature: without(addDays(ref, 2)) };
    const rows = [1, 2].map((n) => mlInputs(target, mlWindow(target, ref)!, n));
    expect(rows.map((r) => Number.isNaN(r.temperature_vs_28_days))).toEqual([false, true]);
    expect(Number.isFinite(predictMiddle(model, toRow(rows[1]!)))).toBe(true);
    const past = { ...f, temperature: without(addDays(ref, -27)) };
    expect(mlInputs(past, mlWindow(past, ref)!, 1).temperature_vs_28_days).toBeNaN();
    for (const litres of [undefined, 0]) {
      const sales = new Map(f.sales);
      if (litres === undefined) sales.delete(addDays(ref, -27));
      else sales.set(addDays(ref, -27), litres);
      expect(mlWindow({ ...f, sales }, ref)).toBeNull();
    }
  });
});

describe('the trees (LightGBM decision types)', () => {
  /** One question: input 0 ≤ `threshold` → 10, else 20. */
  const tree = (type: number, threshold = 0.5): Tree => ({
    feature: [0],
    threshold: [threshold],
    type: [type],
    left: [-1],
    right: [-2],
    value: [10, 20],
  });
  const ask = (t: Tree, x: number) => predict(buildForest([t]), [x]);

  it('goes left up to the threshold, included', () => {
    expect([0.4, 0.5, 0.6].map((x) => ask(tree(2), x))).toEqual([10, 10, 20]);
  });

  it('no missing type (the type of our file, 2): NaN is read as 0', () => {
    expect([ask(tree(2), Number.NaN), ask(tree(2, -1), Number.NaN)]).toEqual([10, 20]);
  });

  it('missing = NaN: goes to the default side; 0 is a normal number', () => {
    const [left, right] = [2 + (2 << 2), 2 << 2];
    expect([ask(tree(left, -1), Number.NaN), ask(tree(right), Number.NaN)]).toEqual([10, 20]);
    expect(ask(tree(right), 0)).toBe(10);
  });

  it('missing = zero: 0 and NaN go to the default side', () => {
    const right = 1 << 2;
    expect([0, Number.NaN, 0.4].map((x) => ask(tree(right), x))).toEqual([20, 20, 10]);
  });

  it('refuses a categorical question, and adds the trees, one-leaf trees included', () => {
    expect(() => buildForest([tree(1)])).toThrow('categorical');
    const leaf: Tree = { feature: [], threshold: [], type: [], left: [], right: [], value: [3] };
    expect(predict(buildForest([leaf, tree(2), leaf, tree(2)]), [1])).toBe(46);
  });

  it('puts the range in order: 0 ≤ low ≤ middle ≤ high', () => {
    expect(putInOrder({ low: -1, middle: 0.5, high: 0.4 })).toEqual({
      low: 0,
      middle: 0.5,
      high: 0.5,
    });
    expect(putInOrder({ low: 0.7, middle: 0.5, high: 0.9 })).toEqual({
      low: 0.5,
      middle: 0.5,
      high: 0.9,
    });
    expect(putInOrder({ low: -1, middle: -0.5, high: -0.2 })).toEqual({
      low: 0,
      middle: 0,
      high: 0,
    });
  });
});
