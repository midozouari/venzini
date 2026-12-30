// The forecast's sentences (MOD-EXPL, ALG-08, D-11, TPL-FC-01 to 38): each
// factor, the uncertain reason and the baseline note, filled from the engine's numbers with fillTemplate.
// No text is generated; every blank comes from the input or the result (TC-AI-04b). Pure.
//
// Forecast uses Explanation, never the opposite (P6-T0): this file imports nothing from forecast/. It
// declares only the facts its sentences read; the engine's ForecastResult (forecast/engine/
// forecast-engine.ts) must fit them, which the compiler checks where ForecastService calls explainForecast.
import {
  displayDay,
  type Factor,
  fillTemplate,
  formatLitres,
  stockout,
  type WeatherCondition,
} from '@venzini/contracts';
import type { z } from 'zod';

type FactorRow = z.infer<typeof Factor>;

/** One engine factor with the values its sentence needs (the engine's FactorResult, TPL-FC-01 to 06). */
export type FactorFacts = { impactPct: number; available: boolean } & (
  | { factor: 'recent_sales'; averageLitres: number; day: string; degraded: boolean }
  | {
      factor: 'seasonality';
      month: number;
      indexPct: number;
      change: { month: number; refMonth: number; usualPct: number } | null;
    }
  | {
      factor: 'weather';
      strongest: {
        date: string;
        condition: WeatherCondition;
        tempC: number;
        effectPct: number;
      } | null;
      missingDays: number;
    }
  | { factor: 'seasonality'; byModel: true }
  | {
      factor: 'weather';
      byModel: true;
      strongest: { date: string; tempC: number; effectPct: number } | null;
      missingDays: number;
      pastMissing: boolean;
    }
  | {
      factor: 'calendar';
      byModel: true;
      holiday: { date: string; name: string; effectPct: number } | null;
    }
  | { factor: 'local_events'; event: { date: string; name: string; impactPct: number } | null }
  | { factor: 'calendar'; holiday: { date: string; name: string; effectPct: number } | null }
  | { factor: 'previous_orders'; ratioPct: number | null }
);

/** Why a forecast is uncertain (the engine's UncertainReason, BR-27). */
export type UncertainReason =
  'short_history' | 'missing_weather' | 'missing_sales_days' | 'variation';

/** What the sentences read from the engine's result (its ForecastResult). */
export interface ForecastFacts {
  overallConfidence: number;
  baseline: 'own' | 'similar_stations';
  factors: readonly FactorFacts[];
  confidenceNotes: {
    reasons: readonly UncertainReason[];
    variationPct: number;
    missingSalesDays: number;
    missingWeatherDays: number;
  };
}

type ByModel<F extends FactorFacts['factor']> = Extract<FactorFacts, { factor: F; byModel: true }>;
/** The facts of the formula (the factors marked `byModel` are those of the trained model). */
type Of<F extends FactorFacts['factor']> = Exclude<
  Extract<FactorFacts, { factor: F }>,
  { byModel: true }
>;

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

/** SDD 5.9.1 weather table: a day is hot from 30 °C. */
const HOT_FROM_C = 30;

const monthName = (m: number) => MONTHS[m - 1]!;
const weekdayName = (day: string) => WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]!;
/** A percentage without its sign, as given (5 → "5%", -1.2 → "1.2%"). */
const pct = (n: number) => `${Math.abs(n)}%`;
const raisesLowers = (n: number) => (n > 0 ? 'raises' : 'lowers');
const higherLower = (n: number) => (n > 0 ? 'higher' : 'lower');

export interface ExplainContext {
  stationId: string;
  fuelName: string;
  result: ForecastFacts;
}

export interface Explanations {
  /** The engine's factors with their sentences, in the engine's order. */
  factors: FactorRow[];
  /** TPL-FC-09 for a similar-stations baseline (TBL-17: set exactly then), else null. */
  baselineNote: string | null;
  /** The first uncertain reason's sentence, null when not uncertain. */
  uncertainReason: string | null;
}

/** The sentences of a forecast. */
export function explainForecast(ctx: ExplainContext): Explanations {
  const { result } = ctx;
  const confidence = `${result.overallConfidence}%`;
  const baselineNote =
    result.baseline === 'similar_stations'
      ? fillTemplate('TPL-FC-09', { station: ctx.stationId, fuel: ctx.fuelName, pct: confidence })
      : null;
  const first = result.confidenceNotes.reasons[0];
  return {
    factors: result.factors.map((f) => ({
      factor: f.factor,
      impact_pct: f.impactPct,
      available: f.available,
      explanation: factorSentence(f, ctx),
    })),
    baselineNote,
    uncertainReason: first ? reasonSentence(first, ctx, baselineNote) : null,
  };
}

/** TPL-FC-08 to 11: why the forecast is uncertain. */
function reasonSentence(
  reason: UncertainReason,
  ctx: ExplainContext,
  baselineNote: string | null,
): string {
  const notes = ctx.result.confidenceNotes;
  const confidence = `${ctx.result.overallConfidence}%`;
  switch (reason) {
    case 'short_history':
      return baselineNote!;
    case 'missing_weather':
      return fillTemplate('TPL-FC-08', {
        pct: confidence,
        missing_input: 'weather data',
        days: notes.missingWeatherDays,
      });
    case 'missing_sales_days':
      return fillTemplate('TPL-FC-10', { pct: confidence, days: notes.missingSalesDays });
    case 'variation':
      return fillTemplate('TPL-FC-11', { pct: confidence, spread: `${notes.variationPct}%` });
  }
}

function factorSentence(f: FactorFacts, ctx: ExplainContext): string {
  switch (f.factor) {
    case 'recent_sales':
      return recentSales(f, ctx);
    case 'seasonality':
      return 'byModel' in f ? modelSeason(f) : seasonality(f);
    case 'weather':
      return 'byModel' in f ? modelTemperature(f) : weather(f);
    case 'local_events':
      return localEvents(f);
    case 'calendar':
      return 'byModel' in f ? modelHoliday(f) : calendar(f);
    case 'previous_orders':
      return previousOrders(f);
  }
}

/** TPL-FC-01 (own weekday baseline), 12 (similar stations), 13 and 14 (the 28-day mean, ALG-01). */
function recentSales(f: Of<'recent_sales'>, ctx: ExplainContext): string {
  const values = {
    fuel: ctx.fuelName,
    litres: formatLitres(f.averageLitres),
    weekday: weekdayName(f.day),
  };
  const similar = ctx.result.baseline === 'similar_stations';
  if (similar) return fillTemplate(f.degraded ? 'TPL-FC-14' : 'TPL-FC-12', values);
  return fillTemplate(f.degraded ? 'TPL-FC-13' : 'TPL-FC-01', values);
}

/**
 * TPL-FC-18 when not available; TPL-FC-16 when the week moves into another month whose index usually
 * differs from the reference month's; otherwise no change is applied: TPL-FC-15, or TPL-FC-17 when the
 * month is close to the yearly average.
 */
function seasonality(f: Of<'seasonality'>): string {
  if (!f.available) return fillTemplate('TPL-FC-18', {});
  if (f.change && f.change.usualPct !== 0)
    return fillTemplate('TPL-FC-16', {
      month: monthName(f.change.month),
      pct: pct(f.change.usualPct),
      higher_lower: higherLower(f.change.usualPct),
      ref_month: monthName(f.change.refMonth),
    });
  // Day 1's month; a move to a month within 0.5% of the reference month changes nothing in whole %.
  const month = monthName(f.month);
  if (f.indexPct === 0) return fillTemplate('TPL-FC-17', { month });
  return fillTemplate('TPL-FC-15', {
    month,
    pct: pct(f.indexPct),
    higher_lower: higherLower(f.indexPct),
  });
}

/** "Hot", "Rainy", "Hot and rainy" (SDD weather table); another condition by its name. */
function conditionWord(condition: WeatherCondition, tempC: number): string {
  const hot = tempC >= HOT_FROM_C;
  if (condition === 'rain') return hot ? 'Hot and rainy' : 'Rainy';
  if (hot) return 'Hot';
  return condition.charAt(0).toUpperCase() + condition.slice(1);
}

/** TPL-FC-03 (a day moves demand), 27 (and some days missing), 19 (none moves it), 20 (none, some missing). */
function weather(f: Of<'weather'>): string {
  const s = f.strongest;
  if (!s)
    return f.missingDays > 0
      ? fillTemplate('TPL-FC-20', { days: f.missingDays })
      : fillTemplate('TPL-FC-19', {});
  const values = {
    condition: conditionWord(s.condition, s.tempC),
    temp: s.tempC,
    date: displayDay(s.date),
    raises_lowers: raisesLowers(s.effectPct),
    pct: pct(s.effectPct),
  };
  return f.missingDays > 0
    ? fillTemplate('TPL-FC-27', { ...values, days: f.missingDays })
    : fillTemplate('TPL-FC-03', values);
}

/** TPL-FC-04 (the first event of the week), 28 (an event of 0%), 21 (none). */
function localEvents(f: Of<'local_events'>): string {
  const e = f.event;
  if (!e) return fillTemplate('TPL-FC-21', {});
  const values = { event: e.name, date: displayDay(e.date) };
  if (e.impactPct === 0) return fillTemplate('TPL-FC-28', values);
  return fillTemplate('TPL-FC-04', {
    ...values,
    raises_lowers: raisesLowers(e.impactPct),
    pct: pct(e.impactPct),
  });
}

/** TPL-FC-05 (the first holiday of the week), 22 (its effect cannot be estimated), 29 (0%), 23 (none). */
function calendar(f: Of<'calendar'>): string {
  const h = f.holiday;
  if (!h) return fillTemplate('TPL-FC-23', {});
  const values = { holiday: h.name, date: displayDay(h.date) };
  if (!f.available) return fillTemplate('TPL-FC-22', values);
  if (h.effectPct === 0) return fillTemplate('TPL-FC-29', values);
  return fillTemplate('TPL-FC-05', {
    ...values,
    raises_lowers: raisesLowers(h.effectPct),
    pct: pct(h.effectPct),
  });
}

/** The trained model, TPL-FC-31 (the time of the year moves the week), 32 (it does not). */
function modelSeason(f: ByModel<'seasonality'>): string {
  if (f.impactPct === 0) return fillTemplate('TPL-FC-32', {});
  return fillTemplate('TPL-FC-31', {
    raises_lowers: raisesLowers(f.impactPct),
    pct: pct(f.impactPct),
  });
}

/**
 * The trained model, which knows the temperature and not the rain: TPL-FC-36 (the last 28 days are not
 * complete), 33 (a day moves the forecast), 34 (and some days missing), 35 (none moves it), 20 (none, some
 * missing).
 */
function modelTemperature(f: ByModel<'weather'>): string {
  if (f.pastMissing) return fillTemplate('TPL-FC-36', {});
  const s = f.strongest;
  if (!s)
    return f.missingDays > 0
      ? fillTemplate('TPL-FC-20', { days: f.missingDays })
      : fillTemplate('TPL-FC-35', {});
  const values = {
    temp: s.tempC,
    date: displayDay(s.date),
    raises_lowers: raisesLowers(s.effectPct),
    pct: pct(s.effectPct),
  };
  return f.missingDays > 0
    ? fillTemplate('TPL-FC-34', { ...values, days: f.missingDays })
    : fillTemplate('TPL-FC-33', values);
}

/**
 * The trained model: TPL-FC-05 (the first holiday of the week), 37 (it changes nothing), 38 (none, but one
 * just before or after the week counts), 23 (none).
 */
function modelHoliday(f: ByModel<'calendar'>): string {
  const h = f.holiday;
  if (!h)
    return f.impactPct === 0
      ? fillTemplate('TPL-FC-23', {})
      : fillTemplate('TPL-FC-38', {
          raises_lowers: raisesLowers(f.impactPct),
          pct: pct(f.impactPct),
        });
  const values = { holiday: h.name, date: displayDay(h.date) };
  if (h.effectPct === 0) return fillTemplate('TPL-FC-37', values);
  return fillTemplate('TPL-FC-05', {
    ...values,
    raises_lowers: raisesLowers(h.effectPct),
    pct: pct(h.effectPct),
  });
}

/** TPL-FC-24 while orders are not used (Phase 5), TPL-FC-06 once an engine uses them. */
function previousOrders(f: Of<'previous_orders'>): string {
  if (!f.available || f.ratioPct === null) return fillTemplate('TPL-FC-24', {});
  return fillTemplate('TPL-FC-06', {
    pct: pct(f.ratioPct),
    above_below: f.ratioPct >= 0 ? 'above' : 'below',
  });
}

/**
 * The tank level factor (TPL-FC-07, 25, 26), worked out on read and never stored: the stock is only known
 * now. TPL-FC-07 when the tank runs out within the 7 days (stockout, Eq. 13 and 14), TPL-FC-25 when it
 * lasts, TPL-FC-26 when the station has no tank level (ERR-DATA-01, not available), TPL-FC-30 when the
 * tank is empty (level 0 or less; stockout keeps 0 hours).
 */
export function tankLevelFactor(
  levelL: number | null,
  daily: readonly { date: string; litres: number }[],
  stationId: string,
): FactorRow {
  const base = { factor: 'current_tank_level' as const, impact_pct: 0 };
  if (levelL === null)
    return { ...base, available: false, explanation: fillTemplate('TPL-FC-26', {}) };
  if (levelL <= 0)
    return {
      ...base,
      available: true,
      explanation: fillTemplate('TPL-FC-30', { station: stationId }),
    };
  const out = stockout(
    levelL,
    daily.map((d) => d.litres),
  );
  const explanation = out
    ? fillTemplate('TPL-FC-07', {
        litres: formatLitres(levelL),
        date: displayDay(daily[out.day - 1]!.date),
      })
    : fillTemplate('TPL-FC-25', {
        litres: formatLitres(levelL),
        date: displayDay(daily[daily.length - 1]!.date),
      });
  return { ...base, available: true, explanation };
}

/** The order of factors with the same |impact|, so the list never changes between reads. */
const TIE_ORDER: FactorRow['factor'][] = [
  'recent_sales',
  'current_tank_level',
  'seasonality',
  'weather',
  'local_events',
  'calendar',
  'previous_orders',
];

/** Largest |impact| first (Eq. 7, FR-22); ties in a fixed order. */
export function sortFactors(factors: readonly FactorRow[]): FactorRow[] {
  return [...factors].sort(
    (a, b) =>
      Math.abs(b.impact_pct) - Math.abs(a.impact_pct) ||
      TIE_ORDER.indexOf(a.factor) - TIE_ORDER.indexOf(b.factor),
  );
}
