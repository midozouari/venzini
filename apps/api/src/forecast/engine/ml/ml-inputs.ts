// The 22 inputs of fc-ml-1.0.0, exactly as in ml/src/features.py. Each one is known on the reference day,
// except the temperature of the target day, which is a weather forecast. "Ratio" = divided by the average
// sales of the 28 days up to the reference day. Pure.
import type { Series } from '../stat/sales-series';
import { addDays } from '../../../data/dates';
import { daysEndingOn, mean } from '../stat/days';

/** The inputs in the order the trees read them. ml-inputs.spec.ts compares it with the model's own list. */
export const ML_INPUTS = [
  'days_ahead',
  'is_diesel',
  'same_weekday_1',
  'same_weekday_2',
  'same_weekday_3',
  'same_weekday_4',
  'last_7_days',
  'last_day',
  'variation',
  'temperature_vs_28_days',
  'weekday',
  'is_weekend',
  'season_sin',
  'season_cos',
  'is_holiday',
  'days_to_holiday',
  'days_since_holiday',
  'christmas_day',
  'special_1',
  'special_2',
  'special_3',
  'special_4',
] as const;
export type MlInputName = (typeof ML_INPUTS)[number];
/** One row for the trees. A missing temperature is NaN. */
export type MlInputs = Record<MlInputName, number>;

/** What changes from one country to another (docs/sdd-deviations.md, P9-T5). Days: 0 = Monday … 6 = Sunday. */
export interface CountrySettings {
  readonly firstWorkingDay: number;
  readonly weekend: readonly number[];
  /** True when 24 December to 2 January are special days, as in the United Kingdom. */
  readonly christmas: boolean;
}

export const TUNISIA: CountrySettings = Object.freeze({
  firstWorkingDay: 0,
  weekend: Object.freeze([5, 6]),
  christmas: false,
});

/** The days of sales, and of temperature, before each forecast. */
export const ML_WINDOW_DAYS = 28;
/** days_to_holiday and days_since_holiday stop here: 5 = "no holiday near". */
export const NEAR_DAYS = 5;

/** What the inputs are calculated from. Days without an entry are missing. */
export interface MlFacts {
  diesel: boolean;
  sales: Series;
  temperature: ReadonlyMap<string, number>;
  holidays: ReadonlySet<string>;
  country: CountrySettings;
}

/** The 28 days up to one reference day. */
export interface MlWindow {
  referenceDate: string;
  average: number;
  last7: number;
  lastDay: number;
  /** Population standard deviation. */
  spread: number;
  /** NaN when a day has no temperature. */
  averageTemperature: number;
}

/** Null when a day of the 28 has no sales: the model has never learned from a series with holes. */
export function mlWindow(facts: MlFacts, referenceDate: string): MlWindow | null {
  const days = daysEndingOn(referenceDate, ML_WINDOW_DAYS);
  const sales = days.map((d) => facts.sales.get(d) ?? 0);
  if (sales.some((litres) => !(litres > 0))) return null;
  const average = mean(sales);
  return {
    referenceDate,
    average,
    last7: mean(sales.slice(-7)),
    lastDay: sales.at(-1)!,
    spread: Math.sqrt(Math.max(mean(sales.map((s) => s * s)) - average * average, 0)),
    averageTemperature: mean(days.map((d) => facts.temperature.get(d) ?? Number.NaN)),
  };
}

/** 24 Dec = 1, 25 Dec = 2 … 2 Jan = 10, other days = 0. */
function christmasDay(day: string, country: CountrySettings): number {
  if (!country.christmas) return 0;
  const [month, date] = [day.slice(5, 7), Number(day.slice(8, 10))];
  if (month === '12' && date >= 24) return date - 23;
  return month === '01' && date <= 2 ? date + 8 : 0;
}

/** Days from `day` to the nearest holiday, forward (step 1) or back (step −1), 5 when none is nearer. */
function daysToHoliday(day: string, step: 1 | -1, holidays: ReadonlySet<string>): number {
  for (let n = 1; n < NEAR_DAYS; n++) if (holidays.has(addDays(day, step * n))) return n;
  return NEAR_DAYS;
}

/** The place of the day in the year as a point on a circle, so 31 December is next to 1 January. */
export function seasonOf(day: string): Pick<MlInputs, 'season_sin' | 'season_cos'> {
  const start = Date.parse(`${day.slice(0, 4)}-01-01T00:00:00Z`);
  const dayOfYear = (Date.parse(`${day}T00:00:00Z`) - start) / 86_400_000;
  const angle = (2 * Math.PI * dayOfYear) / 365.25;
  return { season_sin: Math.fround(Math.sin(angle)), season_cos: Math.fround(Math.cos(angle)) };
}

/** The inputs for the day `ahead` (1 to 7) days after the window's reference day. */
export function mlInputs(facts: MlFacts, window: MlWindow, ahead: number): MlInputs {
  const { sales, holidays, country } = facts;
  const target = addDays(window.referenceDate, ahead);
  const weekday = (new Date(`${target}T00:00:00Z`).getUTCDay() + 6) % 7;
  const ratio = (litres: number) => litres / window.average;
  const same = (week: number) => ratio(sales.get(addDays(target, -7 * week))!);
  const special = (week: number) => {
    const day = addDays(target, -7 * week);
    return holidays.has(day) || christmasDay(day, country) > 0 ? 1 : 0;
  };
  const row: MlInputs = {
    days_ahead: ahead,
    is_diesel: facts.diesel ? 1 : 0,
    same_weekday_1: same(1),
    same_weekday_2: same(2),
    same_weekday_3: same(3),
    same_weekday_4: same(4),
    last_7_days: ratio(window.last7),
    last_day: ratio(window.lastDay),
    variation: ratio(window.spread),
    temperature_vs_28_days:
      (facts.temperature.get(target) ?? Number.NaN) - window.averageTemperature,
    weekday: (weekday - country.firstWorkingDay + 7) % 7,
    is_weekend: country.weekend.includes(weekday) ? 1 : 0,
    ...seasonOf(target),
    is_holiday: holidays.has(target) ? 1 : 0,
    days_to_holiday: daysToHoliday(target, 1, holidays),
    days_since_holiday: daysToHoliday(target, -1, holidays),
    christmas_day: christmasDay(target, country),
    special_1: special(1),
    special_2: special(2),
    special_3: special(3),
    special_4: special(4),
  };
  // The model learned from 32-bit numbers, so it must be asked with 32-bit numbers.
  for (const name of ML_INPUTS) row[name] = Math.fround(row[name]);
  return row;
}

/** The row as the trees read it. */
export const toRow = (inputs: MlInputs): Float64Array =>
  Float64Array.from(ML_INPUTS, (name) => inputs[name]);
