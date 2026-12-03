// Scenario sets SC-01 to SC-08 (SRS 16.1, SDD 5.11.3 and 8.2) as overlays on the base data set (P2-T6).
// Applied only when seeding an empty database. SC-02 to SC-08 (except SC-05) seed no plan for the demo
// day: the base plan PL-2211 was computed for the base resources, so the manager generates a new one.
import { REFERENCE_DATE } from '../master';
import { levelForHours } from '../planning';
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
  'SC-07': 'Risk boundaries: 23, 24, 72 and 73 hours to stockout; confidence 69% and 70%',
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
/** SC-07: hours to stockout at the start of the delivery day, and forecast confidences. */
export const SC07_HOURS = [
  { station: 'ST001', fuel: 'P95', hours: 23 },
  { station: 'ST005', fuel: 'DIESEL', hours: 24 },
  { station: 'ST009', fuel: 'P95', hours: 72 },
  { station: 'ST012', fuel: 'DIESEL', hours: 73 },
];
export const SC07_CONFIDENCE = [
  { station: 'ST004', fuel: 'P95', confidence: 69 },
  { station: 'ST006', fuel: 'DIESEL', confidence: 70 },
];
/** SC-08: the remote low-volume station at high risk. */
export const SC08 = { station: 'ST018', fuel: 'P95', hours: 12 };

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

/** Sets a tank's level so it lasts exactly `hours` from the start of the delivery day (ALG-02). */
function setHours(d: Dataset, station: string, fuel: string, hours: number): Dataset {
  const fc = d.forecast.find((f) => f.station_id === station && f.fuel_type_id === fuel);
  if (!fc) throw new Error(`No forecast for ${station} ${fuel}`);
  const demand = (fc.daily_values as DailyValue[]).map((v) => v.litres);
  const level = levelForHours(hours, demand);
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

/** Returns the data set of a scenario. The base set is never changed in place. */
// eslint-disable-next-line complexity -- MVP baseline P2-T8 (13)
export function applyScenario(base: Dataset, scenario: Scenario): Dataset {
  const id = scenario === 'SC-03' ? 'SC-03a' : scenario;
  if (id === 'SC-01' || id === 'SC-05') return base;
  let d = withoutDemoPlan(base);
  const onDemoDay = (rv: string) => rv === DEMO_RV;

  switch (id) {
    case 'SC-02':
      d = {
        ...d,
        tanker_availability: d.tanker_availability.map((a) =>
          onDemoDay(a.resource_version_id) && SC02_UNAVAILABLE.includes(a.tanker_id)
            ? { ...a, available: false }
            : a,
        ),
      };
      break;
    case 'SC-03a':
      d = {
        ...d,
        driver_availability: d.driver_availability.map((a) =>
          onDemoDay(a.resource_version_id) ? { ...a, available: false } : a,
        ),
      };
      break;
    case 'SC-03b':
      d = {
        ...d,
        tanker_availability: d.tanker_availability.map((a) =>
          onDemoDay(a.resource_version_id) ? { ...a, available: false } : a,
        ),
      };
      break;
    case 'SC-03c':
      d = {
        ...d,
        warehouse_stock: d.warehouse_stock.map((s) =>
          onDemoDay(s.resource_version_id) && s.warehouse_id === 'WH-SUD'
            ? { ...s, stock_l: 0 }
            : s,
        ),
      };
      break;
    case 'SC-04': {
      const far = new Set(SC04_FAR);
      d = {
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
      break;
    }
    case 'SC-06': {
      const { station, fuel } = SC06.noHistory;
      const week = new Set(dayRange(addDays(REFERENCE_DATE, 1), addDays(REFERENCE_DATE, 7)));
      d = {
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
      break;
    }
    case 'SC-07': {
      for (const h of SC07_HOURS) d = setHours(d, h.station, h.fuel, h.hours);
      d = {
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
          return { ...f, daily_values: days, overall_confidence: c.confidence };
        }),
      };
      break;
    }
    case 'SC-08':
      d = setHours(d, SC08.station, SC08.fuel, SC08.hours);
      break;
  }
  return d;
}
