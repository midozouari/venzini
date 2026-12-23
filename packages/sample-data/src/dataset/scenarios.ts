// Scenario sets SC-01 to SC-08 (SRS 16.1, SDD 5.11.3 and 8.2) as overlays on the base data set (P2-T6).
// Applied only when seeding an empty database. SC-02 to SC-08 (except SC-05) seed no plan for the demo
// day: the base plan PL-2211 was computed for the base resources, so the manager generates a new one.
import { fillTemplate, isUncertain } from '@venzini/contracts';
import { REFERENCE_DATE } from '../master';
import { addDays, dayRange } from '../dates';
import type { Dataset } from './types';

export const SCENARIOS = [
  'SC-01',
  'SC-02',
  'SC-03',
  'SC-03a',
  'SC-03b',
  'SC-03c',
  'SC-04',
  'SC-05',
  'SC-06',
  'SC-07',
  'SC-08',
] as const;
export type Scenario = (typeof SCENARIOS)[number];

export const SCENARIO_DESCRIPTIONS: Record<Scenario, string> = {
  'SC-01': 'Normal day: the base set',
  'SC-02': 'Tanker shortage: T-01 and T-03 also unavailable, capacity about 65% of demand',
  'SC-03': 'Critical resource missing (= SC-03a)',
  'SC-03a': 'Critical resource missing: no driver available',
  'SC-03b': 'Critical resource missing: no tanker available',
  'SC-03c': 'Critical resource missing: WH-SUD has no stock',
  'SC-04':
    'Tight delivery windows (6 stations, 2 hours) and long distances (3 outlying stations × 1.8)',
  'SC-05': 'Edits: the base set with the demo-day plan to edit',
  'SC-06':
    'Data gaps: ST019 Diesel without history, no Tunis South weather in the forecast week, no distances for ST016',
  'SC-07':
    'Risk boundaries: 23, 24, 72 and 73 hours to stockout (fc-stat-1.0.0); confidence 69% and 70% in the stored fc-sim-1.1.0 forecasts only',
  'SC-08': 'Fairness: remote low-volume ST018 at high risk (12 hours)',
};

export function isScenario(value: string): value is Scenario {
  return (SCENARIOS as readonly string[]).includes(value);
}

/** Demo-day resource version (03 Nov). */
const DEMO_RV = 'RV-0192';
const DEMO_PLAN = 'PL-2211';

/** SC-02: tankers made unavailable on top of the base set's T-06. */
export const SC02_UNAVAILABLE = ['T-01', 'T-03'];
/** SC-04: stations with a 2-hour window, and outlying stations whose distances are × 1.8. */
export const SC04_WINDOWS: Record<string, [string, string]> = {
  ST001: ['09:00', '11:00'],
  ST005: ['10:00', '12:00'],
  ST009: ['08:00', '10:00'],
  ST012: ['13:00', '15:00'],
  ST016: ['07:00', '09:00'],
  ST019: ['11:00', '13:00'],
};
export const SC04_FAR = ['ST003', 'ST017', 'ST018'];
export const SC04_DETOUR = 1.8;
/** SC-06: the gaps. */
export const SC06 = {
  noHistory: { station: 'ST019', fuel: 'DIESEL' },
  noWeather: 'Tunis South',
  noDistances: 'ST016',
};
/**
 * SC-07: hours to stockout at the start of the delivery day, and forecast confidences.
 *
 * The levels were worked out once from the API's fc-stat-1.0.0 forecasts at the reference date 02 Nov 2026
 * (P5-T5), not from the stored fc-sim-1.1.0 rows, which the API no longer reads: 24 h is day 1's forecast
 * and 72 h the sum of days 1 to 3, so both are exact; 23 h and 73 h are within 0.1 h. The sample data
 * cannot run the API's engine, so apps/api/test/backtest/risk-scenarios.seed.spec.ts runs the real engine
 * and scorer on them: a forecast change makes that test fail.
 */
export const SC07_HOURS = [
  { station: 'ST001', fuel: 'P95', hours: 23, levelL: 632 },
  { station: 'ST005', fuel: 'DIESEL', hours: 24, levelL: 692 },
  { station: 'ST009', fuel: 'P95', hours: 72, levelL: 1941 },
  { station: 'ST012', fuel: 'DIESEL', hours: 73, levelL: 2170 },
];
export const SC07_CONFIDENCE = [
  { station: 'ST004', fuel: 'P95', confidence: 69 },
  { station: 'ST006', fuel: 'DIESEL', confidence: 70 },
];
/** SC-08: the remote low-volume station at high risk; level from fc-stat-1.0.0 as in SC-07 (12.03 h). */
export const SC08 = { station: 'ST018', fuel: 'P95', hours: 12, levelL: 189 };

interface DailyValue {
  date: string;
  litres: number;
  confidence: number;
  band_low: number;
  band_high: number;
}

function withoutDemoPlan(d: Dataset): Dataset {
  const stops = new Set(d.stop.filter((s) => s.plan_id === DEMO_PLAN).map((s) => s.stop_id));
  return {
    ...d,
    plan: d.plan.filter((p) => p.plan_id !== DEMO_PLAN),
    route: d.route.filter((r) => r.plan_id !== DEMO_PLAN),
    stop: d.stop.filter((s) => s.plan_id !== DEMO_PLAN),
    stop_quantity: d.stop_quantity.filter((q) => !stops.has(q.stop_id)),
    risk: d.risk.filter((r) => r.plan_id !== DEMO_PLAN),
    plan_edit: d.plan_edit.filter((e) => e.plan_id !== DEMO_PLAN),
  };
}

/** Sets a tank's level (one of the pinned levels of SC-07 and SC-08). */
function setLevel(d: Dataset, station: string, fuel: string, level: number): Dataset {
  return {
    ...d,
    tank: d.tank.map((t) =>
      t.station_id === station && t.fuel_type_id === fuel
        ? {
            ...t,
            current_level_l: level,
            level_updated_at: t.level_updated_at ?? `${REFERENCE_DATE}T07:00:00Z`,
          }
        : t,
    ),
  };
}

const onDemoDay = (rv: string) => rv === DEMO_RV;

/** SC-02: two tankers unavailable on the demo day. */
function sc02(d: Dataset): Dataset {
  return {
    ...d,
    tanker_availability: d.tanker_availability.map((a) =>
      onDemoDay(a.resource_version_id) && SC02_UNAVAILABLE.includes(a.tanker_id)
        ? { ...a, available: false }
        : a,
    ),
  };
}

/** SC-03a: no driver available on the demo day. */
function sc03a(d: Dataset): Dataset {
  return {
    ...d,
    driver_availability: d.driver_availability.map((a) =>
      onDemoDay(a.resource_version_id) ? { ...a, available: false } : a,
    ),
  };
}

/** SC-03b: no tanker available on the demo day. */
function sc03b(d: Dataset): Dataset {
  return {
    ...d,
    tanker_availability: d.tanker_availability.map((a) =>
      onDemoDay(a.resource_version_id) ? { ...a, available: false } : a,
    ),
  };
}

/** SC-03c: no stock at WH-SUD on the demo day. */
function sc03c(d: Dataset): Dataset {
  return {
    ...d,
    warehouse_stock: d.warehouse_stock.map((s) =>
      onDemoDay(s.resource_version_id) && s.warehouse_id === 'WH-SUD' ? { ...s, stock_l: 0 } : s,
    ),
  };
}

/** SC-04: tight delivery windows and longer roads to the far stations. */
function sc04(d: Dataset): Dataset {
  const far = new Set(SC04_FAR);
  return {
    ...d,
    station: d.station.map((s) => {
      const w = SC04_WINDOWS[s.station_id];
      return w ? { ...s, window_open: w[0], window_close: w[1] } : s;
    }),
    distance_entry: d.distance_entry.map((e) =>
      far.has(e.from_point_id) || far.has(e.to_point_id)
        ? {
            ...e,
            km: Math.round(e.km * SC04_DETOUR * 100) / 100,
            minutes: Math.round(e.minutes * SC04_DETOUR),
          }
        : e,
    ),
  };
}

/** SC-06: a series with no history, a region with no weather, a point with no distances. */
function sc06(d: Dataset): Dataset {
  const { station, fuel } = SC06.noHistory;
  const week = new Set(dayRange(addDays(REFERENCE_DATE, 1), addDays(REFERENCE_DATE, 7)));
  return {
    ...d,
    sales_history: d.sales_history.filter(
      (s) => !(s.station_id === station && s.fuel_type_id === fuel),
    ),
    // Its scripted forecast assumed history; v1 forecasts it from similar stations (FR-83).
    forecast: d.forecast.filter((f) => !(f.station_id === station && f.fuel_type_id === fuel)),
    external_factor: d.external_factor.filter(
      (e) => !(e.kind === 'weather' && e.area === SC06.noWeather && week.has(e.factor_date)),
    ),
    distance_entry: d.distance_entry.filter(
      (e) => e.from_point_id !== SC06.noDistances && e.to_point_id !== SC06.noDistances,
    ),
  };
}

/**
 * SC-07's uncertain sentence (the forecast table requires one below 70%, P5-T4): TPL-FC-11 with the
 * spread read back from day 1's 80% band, cv = (high − litres) ÷ (1.28 × litres × sqrt(1 + 1/4)).
 */
function sc07Reason(confidence: number, day: DailyValue): string {
  const cv = (day.band_high - day.litres) / (1.28 * day.litres * Math.sqrt(1.25));
  return fillTemplate('TPL-FC-11', {
    pct: `${confidence}%`,
    spread: `${Math.round(cv * 100)}%`,
  });
}

/** SC-07: several urgent tanks and low-confidence forecasts. */
function sc07(base: Dataset): Dataset {
  let d = base;
  for (const h of SC07_HOURS) d = setLevel(d, h.station, h.fuel, h.levelL);
  return {
    ...d,
    forecast: d.forecast.map((f) => {
      const c = SC07_CONFIDENCE.find(
        (x) => x.station === f.station_id && x.fuel === f.fuel_type_id,
      );
      if (!c) return f;
      // Overall confidence = the lowest daily confidence (FR-21): day 1 is set to it exactly.
      const days = (f.daily_values as DailyValue[]).map((v, i) => ({
        ...v,
        confidence: i === 0 ? c.confidence : Math.max(v.confidence, c.confidence),
      }));
      return {
        ...f,
        daily_values: days,
        overall_confidence: c.confidence,
        uncertain_reason: isUncertain(c.confidence) ? sc07Reason(c.confidence, days[0]!) : null,
      };
    }),
  };
}

/** SC-08: one tank that runs out within the delivery day. */
function sc08(d: Dataset): Dataset {
  return setLevel(d, SC08.station, SC08.fuel, SC08.levelL);
}

/** The change each scenario makes after the demo plan is removed; SC-01 and SC-05 use the base set. */
const SCENARIO_CHANGES: Partial<Record<Scenario, (d: Dataset) => Dataset>> = {
  'SC-02': sc02,
  'SC-03a': sc03a,
  'SC-03b': sc03b,
  'SC-03c': sc03c,
  'SC-04': sc04,
  'SC-06': sc06,
  'SC-07': sc07,
  'SC-08': sc08,
};

/** Returns the data set of a scenario. The base set is never changed in place. */
export function applyScenario(base: Dataset, scenario: Scenario): Dataset {
  const change = SCENARIO_CHANGES[scenario === 'SC-03' ? 'SC-03a' : scenario];
  return change ? change(withoutDemoPlan(base)) : base;
}
