// P2-T5: the v1 sample data set. Determinism (pinned hash), every database rule the seed will meet
// (keys, foreign keys, CHECKs of apps/api/prisma/migrations), the documented history rules, and that
// the MVP fixtures are untouched.
import { PlanNotes } from '@venzini/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../dates';
import { generateFixtures } from '../fixtures';
import { generateExternal as generateMvpExternal } from '../history';
import { REFERENCE_DATE } from '../master';
import { buildDataset, datasetHash, type DatasetResult } from './build';
import { calendarDay } from './calendar';
import { HISTORY_END, HISTORY_RULES, HISTORY_START, HOLDOUT_DAYS, HOLDOUT_START } from './rules';
import type { Dataset } from './types';

/** SHA-256 of the whole data set. Change it only on purpose, after reviewing the difference. */
const PINNED_HASH = '7cacaffb40297fd357c08ba9cf0b2a46909f1883f233db7cba8d0af02aa533a4';

let result: DatasetResult;
let d: Dataset;

beforeAll(() => {
  result = buildDataset();
  d = result.dataset;
}, 60_000);

/** Fails with the offending rows when any row breaks the rule. */
function expectAll<T>(rows: T[], rule: (row: T) => boolean): void {
  expect(rows.filter((r) => !rule(r)).slice(0, 3)).toEqual([]);
}

function expectUnique<T>(rows: T[], key: (row: T) => string): void {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const k of rows.map(key)) {
    if (seen.has(k)) duplicates.push(k);
    seen.add(k);
  }
  expect(duplicates.slice(0, 3)).toEqual([]);
}

const ids = <T>(rows: T[], key: (row: T) => string) => new Set(rows.map(key));

describe('determinism', () => {
  it('builds the same data set on every run (pinned hash)', () => {
    expect(datasetHash(d)).toBe(PINNED_HASH);
    expect(datasetHash(buildDataset().dataset)).toBe(PINNED_HASH);
  }, 60_000);

  it('fills all 26 tables', () => {
    expect(Object.keys(d)).toHaveLength(26);
    for (const [table, rows] of Object.entries(d)) expect(rows.length, table).toBeGreaterThan(0);
  });
});

describe('the MVP demo state is kept', () => {
  it('uses the IDs and values the web app shows', () => {
    const fx = generateFixtures();
    const pl = d.plan.find((p) => p.plan_id === 'PL-2211')!;
    expect(pl).toMatchObject({
      status: 'draft',
      is_current: true,
      resource_version_id: 'RV-0192',
      total_litres: fx.optimal.view.plan.totals.litres,
      total_cost_usd: fx.optimal.view.plan.totals.cost_usd,
    });
    expect(d.route.filter((r) => r.plan_id === 'PL-2211').map((r) => r.route_id)).toEqual(
      fx.optimal.view.routes.map((r) => r.route_id),
    );
    expect(d.decision_log_entry.map((e) => e.entry_id).sort()).toEqual(
      fx.decisions.map((e) => e.entry_id).sort(),
    );
    expect(d.app_user.map((u) => u.id)).toEqual(fx.users.map((u) => u.id));
    expect(d.forecast.map((f) => f.forecast_id)).toEqual(fx.forecasts.map((f) => f.forecast_id));
    const trips = d.route.filter((r) => r.plan_id === 'PL-2204');
    expect(trips.map((r) => [r.route_id, r.trip_status, r.time_gap_min])).toEqual(
      fx.trips.map((t) => [t.route_id, t.trip_status, t.time_gap_min]),
    );
  });

  it('stores no password: the seed hashes DEMO_PASSWORD', () => {
    expect(JSON.stringify(d.app_user)).not.toContain('password');
    expect(JSON.stringify(d)).not.toContain('venzini-demo');
  });

  it('locks rania.m until 12 minutes after the demo clock, after 5 failures in 15 minutes', () => {
    const rania = d.app_user.find((u) => u.login === 'rania.m')!;
    expect(rania.locked_until).toBe('2026-11-02T07:12:00Z');
    expect(d.login_attempt.filter((a) => a.login === 'rania.m' && !a.success)).toHaveLength(5);
  });
});

describe('database rules (apps/api/prisma/migrations)', () => {
  it('has unique primary keys', () => {
    expectUnique(d.station, (r) => r.station_id);
    expectUnique(d.tank, (r) => `${r.station_id}|${r.fuel_type_id}`);
    expectUnique(d.tanker_compartment, (r) => `${r.tanker_id}|${r.position}`);
    expectUnique(d.sales_history, (r) => `${r.station_id}|${r.fuel_type_id}|${r.sale_date}`);
    expectUnique(d.external_factor, (r) => `${r.factor_date}|${r.area}|${r.kind}`);
    expectUnique(d.distance_entry, (r) => `${r.from_point_id}|${r.to_point_id}`);
    expectUnique(d.parameter, (r) => `${r.key}|${r.valid_from}`);
    expectUnique(d.app_user, (r) => r.login.toLowerCase());
    expectUnique(d.session, (r) => r.id);
    expectUnique(d.resource_version, (r) => r.resource_version_id);
    expectUnique(d.resource_version, (r) => `${r.delivery_day}|${r.version_no}`);
    expectUnique(d.forecast, (r) => r.forecast_id);
    expectUnique(
      d.forecast,
      (r) =>
        `${r.station_id}|${r.fuel_type_id}|${r.reference_date}|${r.model_version}|${r.input_version}`,
    );
    expectUnique(d.plan, (r) => r.plan_id);
    expectUnique(d.route, (r) => r.route_id);
    expectUnique(d.route, (r) => `${r.plan_id}|${r.tanker_id}|${r.trip_no}`);
    expectUnique(d.stop, (r) => r.stop_id);
    expectUnique(d.stop, (r) => `${r.plan_id}|${r.station_id}`);
    expectUnique(d.stop, (r) => `${r.route_id}|${r.stop_order}`);
    expectUnique(d.stop_quantity, (r) => `${r.stop_id}|${r.fuel_type_id}`);
    expectUnique(d.risk, (r) => r.risk_id);
    expectUnique(d.plan_edit, (r) => r.edit_id);
    expectUnique(d.decision_log_entry, (r) => r.entry_id);
  });

  it('points every foreign key at an existing row', () => {
    const wh = ids(d.warehouse, (r) => r.warehouse_id);
    const st = ids(d.station, (r) => r.station_id);
    const fuel = ids(d.fuel_type, (r) => r.fuel_type_id);
    const tank = ids(d.tank, (r) => `${r.station_id}|${r.fuel_type_id}`);
    const tanker = ids(d.tanker, (r) => r.tanker_id);
    const driver = ids(d.driver, (r) => r.driver_id);
    const user = ids(d.app_user, (r) => r.id);
    const rv = ids(d.resource_version, (r) => r.resource_version_id);
    const plan = ids(d.plan, (r) => r.plan_id);
    const routeOf = new Map(d.route.map((r) => [r.route_id, r.plan_id]));
    const stop = ids(d.stop, (r) => r.stop_id);

    expectAll(d.station, (r) => r.serving_warehouse_id === null || wh.has(r.serving_warehouse_id));
    expectAll(d.tank, (r) => st.has(r.station_id) && fuel.has(r.fuel_type_id));
    expectAll(d.tanker, (r) => wh.has(r.home_warehouse_id));
    expectAll(d.tanker_compartment, (r) => tanker.has(r.tanker_id));
    expectAll(d.driver, (r) => wh.has(r.home_warehouse_id));
    expectAll(d.sales_history, (r) => tank.has(`${r.station_id}|${r.fuel_type_id}`));
    expectAll(d.parameter, (r) => r.changed_by === null || user.has(r.changed_by));
    expectAll(d.session, (r) => user.has(r.user_id));
    expectAll(d.login_attempt, (r) => r.user_id === null || user.has(r.user_id));
    expectAll(d.resource_version, (r) => user.has(r.saved_by));
    expectAll(
      d.tanker_availability,
      (r) => rv.has(r.resource_version_id) && tanker.has(r.tanker_id),
    );
    expectAll(
      d.driver_availability,
      (r) => rv.has(r.resource_version_id) && driver.has(r.driver_id),
    );
    expectAll(
      d.warehouse_stock,
      (r) => rv.has(r.resource_version_id) && wh.has(r.warehouse_id) && fuel.has(r.fuel_type_id),
    );
    expectAll(d.forecast, (r) => tank.has(`${r.station_id}|${r.fuel_type_id}`));
    expectAll(
      d.plan,
      (r) =>
        rv.has(r.resource_version_id) &&
        user.has(r.created_by) &&
        (r.parent_plan_id === null || plan.has(r.parent_plan_id)),
    );
    expectAll(
      d.route,
      (r) =>
        plan.has(r.plan_id) &&
        tanker.has(r.tanker_id) &&
        driver.has(r.driver_id) &&
        (r.trip_updated_by === null || user.has(r.trip_updated_by)),
    );
    // Composite key (route_id, plan_id) → route (P2-T3).
    expectAll(d.stop, (r) => routeOf.get(r.route_id) === r.plan_id && st.has(r.station_id));
    expectAll(d.stop_quantity, (r) => stop.has(r.stop_id) && fuel.has(r.fuel_type_id));
    expectAll(d.risk, (r) => plan.has(r.plan_id));
    expectAll(d.plan_edit, (r) => plan.has(r.plan_id) && user.has(r.user_id));
    expectAll(d.decision_log_entry, (r) => plan.has(r.plan_id) && user.has(r.user_id));
  });

  it('meets the CHECK constraints of the network tables (P2-T1)', () => {
    const inRange = (lat: number, lon: number) =>
      lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
    expectAll(d.warehouse, (r) => inRange(r.latitude, r.longitude));
    expectAll(d.station, (r) => inRange(r.latitude, r.longitude) && r.window_open < r.window_close);
    expectAll(
      d.tank,
      (r) => r.capacity_l > 0 && r.safety_stock_l >= 0 && r.safety_stock_l < r.capacity_l,
    );
    expectAll(d.tank, (r) => (r.current_level_l === null) === (r.level_updated_at === null));
    expectAll(
      d.tank,
      (r) =>
        r.current_level_l === null || (r.current_level_l >= 0 && r.current_level_l <= r.capacity_l),
    );
    expect(d.tank.filter((r) => r.current_level_l === null).map((r) => r.station_id)).toEqual([
      'ST017',
      'ST017',
    ]);
    expectAll(d.tanker, (r) => r.capacity_l > 0 && r.consumption_l_per_km > 0);
    // Deferred trigger: capacity = sum of compartments (BR-31).
    expectAll(
      d.tanker,
      (t) =>
        d.tanker_compartment
          .filter((c) => c.tanker_id === t.tanker_id)
          .reduce((a, c) => a + c.size_l, 0) === t.capacity_l,
    );
    expectAll(d.tanker_compartment, (r) => r.position >= 1 && r.size_l > 0);
    expectAll(d.sales_history, (r) => Number.isInteger(r.litres_sold) && r.litres_sold >= 0);
    expectAll(
      d.distance_entry,
      (r) => r.km > 0 && r.minutes > 0 && r.from_point_id !== r.to_point_id,
    );
    expect(d.distance_entry).toHaveLength(506);
  });

  it('meets the CHECK constraints of the platform tables (P2-T2)', () => {
    expectAll(d.app_user, (r) => r.login.length >= 3 && r.login.length <= 40);
    expectAll(
      d.resource_version,
      (r) => r.version_no >= 1 && /^RV-\d{4,}$/.test(r.resource_version_id),
    );
    expectAll(d.warehouse_stock, (r) => r.stock_l >= 0);
    // BR-30: only the demo day (03 Nov) is still unlocked.
    expect(d.resource_version.filter((r) => !r.locked).map((r) => r.delivery_day)).toEqual([
      '2026-11-03',
    ]);
  });

  it('meets the CHECK constraints and rules of the planning tables (P2-T3)', () => {
    expectAll(d.forecast, (r) => Array.isArray(r.daily_values) && r.daily_values.length === 7);
    expectAll(d.forecast, (r) => r.overall_confidence >= 0 && r.overall_confidence <= 100);
    expectAll(d.forecast, (r) => r.baseline !== 'similar_stations' || r.baseline_note !== null);
    expectAll(d.forecast, (r) => r.overall_confidence < 70 === (r.uncertain_reason !== null));
    expectAll(d.forecast, (r) => r.forecast_id.length <= 40 && r.input_version.length <= 40);
    const current = d.plan.filter((p) => p.is_current).map((p) => p.delivery_day);
    expect(new Set(current).size).toBe(current.length);
    expect(new Set(current)).toEqual(new Set(d.plan.map((p) => p.delivery_day)));
    expectAll(d.route, (r) => r.trip_no === 1 || r.trip_no === 2);
    expectAll(
      d.route,
      (r) =>
        r.actual_departure === null ||
        r.actual_return === null ||
        r.actual_return > r.actual_departure,
    );
    expectAll(d.route, (r) => r.trip_status !== 'cancelled' || r.cancel_reason !== null);
    expectAll(d.stop, (r) => r.stop_order >= 1);
    expectAll(
      d.stop_quantity,
      (r) => r.recommended_l >= 0 && r.recommended_l % 100 === 0 && r.final_l >= 0,
    );
    expectAll(d.risk, (r) => /^RISK-0[1-7]$/.test(r.type));
    expectAll(d.decision_log_entry, (r) => r.scope !== 'action' || r.stop_id !== null);
    expectAll(d.decision_log_entry, (r) => /^[A-Za-z0-9._:-]{1,100}$/.test(r.correlation_id));
    // Generated IDs fit their columns (varchar(16)).
    expectAll(
      [
        ...d.plan.map((p) => p.plan_id),
        ...d.route.map((r) => r.route_id),
        ...d.stop.map((s) => s.stop_id),
        ...d.risk.map((r) => r.risk_id),
        ...d.plan_edit.map((e) => e.edit_id),
      ],
      (id) => id.length <= 16,
    );
  });

  it('keeps every plan with decisions decided, and only the demo plan open (P2-T4)', () => {
    const decided = new Set(d.plan.filter((p) => p.status === 'decided').map((p) => p.plan_id));
    expectAll(d.decision_log_entry, (e) => decided.has(e.plan_id));
    expect(d.plan.filter((p) => p.status !== 'decided').map((p) => p.plan_id)).toEqual(['PL-2211']);
    expectAll(
      d.stop.filter((s) => decided.has(s.plan_id)),
      (s) => s.decision_status !== 'pending',
    );
  });

  it('gives every plan its notes and every route its legs (P6-T5)', () => {
    for (const p of d.plan) expect(PlanNotes.parse(p.notes)).toEqual(p.notes);
    expect(d.plan.find((p) => p.plan_id === 'PL-2211')!.notes).toEqual({
      fallback_forecast: [{ station_id: 'ST020', fuel_type_id: 'P95', confidence: 60 }],
      data_unavailable: [
        {
          station_id: 'ST017',
          tank_count: 2,
          missing: [
            { fuel_type_id: 'P95', what: 'tank_level' },
            { fuel_type_id: 'DIESEL', what: 'tank_level' },
          ],
        },
      ],
      warehouse_fallbacks: [],
      partly_served: [],
      unpaired_tankers: [],
      cost_missing: [],
      unserved_causes: [],
    });
    for (const r of d.route) {
      const stops = d.stop
        .filter((s) => s.route_id === r.route_id)
        .sort((a, b) => a.stop_order - b.stop_order)
        .map((s) => s.station_id);
      const home = d.tanker.find((t) => t.tanker_id === r.tanker_id)!.home_warehouse_id;
      const path = [home, ...stops, home];
      expect(r.segments.map((g) => [g.from, g.to])).toEqual(
        path.slice(1).map((to, i) => [path[i], to]),
      );
      expect(r.segments.reduce((a, g) => a + g.km, 0)).toBeCloseTo(r.km, 1);
    }
    expectAll(d.stop, (s) => Number.isInteger(s.wait_min) && s.wait_min >= 0);
  });

  it('reports the highest generated ID per sequence', () => {
    expect(result.sequences).toEqual({
      resource_version_seq: 192,
      plan_seq: 2211,
      route_seq: d.route.length,
      stop_seq: d.stop.length,
      risk_seq: d.risk.length,
      plan_edit_seq: Math.max(...d.plan_edit.map((e) => Number(e.edit_id.slice(2)))),
    });
  });
});

describe('the v1 history (docs/sample-data-rules.md)', () => {
  it('covers three years and holds back the last 28 days', () => {
    expect(HISTORY_START).toBe('2023-11-03');
    expect(HISTORY_END).toBe(REFERENCE_DATE);
    expect(HOLDOUT_START).toBe(addDays(HISTORY_END, -(HOLDOUT_DAYS - 1)));
    const days = d.sales_history.map((s) => s.sale_date).sort();
    expect([days[0], days.at(-1)]).toEqual([HISTORY_START, HISTORY_END]);
    const truth = result.history.truth;
    expect(truth).toHaveLength(20 * 2 * 1096);
    expect(truth.filter((t) => t.split === 'holdout')).toHaveLength(20 * 2 * HOLDOUT_DAYS);
  });

  it('gives ST020 Petrol 95 fewer than 14 days of sales in the last 28 (FR-83)', () => {
    const recent = d.sales_history.filter(
      (s) => s.station_id === 'ST020' && s.fuel_type_id === 'P95' && s.sale_date >= HOLDOUT_START,
    );
    expect(recent.length).toBeLessThan(14);
    expect(
      d.sales_history.filter((s) => s.station_id === 'ST020' && s.fuel_type_id === 'P95'),
    ).toHaveLength(HISTORY_RULES.shortHistory.days);
  });

  it('leaves out the outage gap and about 1.5% of random days, and marks about 0.4% outliers', () => {
    const truth = result.history.truth;
    const gap = truth.filter((t) => t.missing_reason === 'outage_gap');
    expect(gap).toHaveLength(2 * 6);
    const random = truth.filter((t) => t.missing_reason === 'random').length / truth.length;
    expect(random).toBeGreaterThan(0.01);
    expect(random).toBeLessThan(0.02);
    const outliers = truth.filter((t) => t.outlier !== null).length / truth.length;
    expect(outliers).toBeGreaterThan(0.002);
    expect(outliers).toBeLessThan(0.006);
  });

  it('explains every observed value exactly by the documented factors', () => {
    for (const t of result.history.truth.filter((x) => x.litres_sold !== null).slice(0, 5000)) {
      const product = t.base_l * t.trend * t.yearly * t.weekly * t.calendar * t.weather * t.event;
      expect(Math.abs(product - t.expected_l)).toBeLessThan(0.05 + t.expected_l * 0.0005);
      expect(Math.abs(t.expected_l * t.noise * t.outlier_factor - t.litres_sold!)).toBeLessThan(
        1 + t.expected_l * 0.002,
      );
    }
  });

  it('applies the Tunisian calendar, Islamic holidays included (approximate dates)', () => {
    expect(calendarDay('2025-03-15').effects).toEqual(['ramadan']);
    expect(calendarDay('2025-03-30')).toMatchObject({
      entry: { holiday: true, name: 'Eid al-Fitr' },
    });
    expect(calendarDay('2025-06-04').effects).toContain('two_days_before_eid');
    expect(calendarDay('2025-07-25').entry).toEqual({ holiday: true, name: 'Republic Day' });
    expect(calendarDay('2025-07-24').effects).toEqual(['day_before_public_holiday']);
    const calendarRows = d.external_factor.filter(
      (e) => e.kind === 'calendar' && e.factor_date === '2025-06-06',
    );
    expect(calendarRows).toHaveLength(3);
  });

  it('stores the external factors that drive the sales, and the MVP’s demo week', () => {
    const truth = result.history.truth.find((t) => t.event !== 1)!;
    const station = d.station.find((s) => s.station_id === truth.station_id)!;
    const event = d.external_factor.find(
      (e) => e.kind === 'event' && e.factor_date === truth.sale_date && e.area === station.region,
    )!;
    expect(1 + (event.value as { impact_pct: number }).impact_pct / 100).toBeCloseTo(
      truth.event,
      4,
    );
    const mvp = generateMvpExternal();
    for (const day of ['2026-11-04', '2026-11-05', '2026-11-08']) {
      for (const region of ['Tunis North', 'Tunis Centre', 'Tunis South']) {
        const row = d.external_factor.find(
          (e) => e.kind === 'weather' && e.factor_date === day && e.area === region,
        );
        expect(row?.value ?? null).toEqual(mvp.weather.get(`${region}|${day}`) ?? null);
      }
    }
  });

  it('has realistic noise: a seasonal-naive forecast misses the holdout by 6-16% (TC-AI-01 needs ≤ 15%)', () => {
    const value = new Map(
      d.sales_history.map((s) => [
        `${s.station_id}|${s.fuel_type_id}|${s.sale_date}`,
        s.litres_sold,
      ]),
    );
    let ape = 0;
    let n = 0;
    for (const s of d.sales_history) {
      if (s.sale_date < HOLDOUT_START || (s.station_id === 'ST020' && s.fuel_type_id === 'P95'))
        continue;
      const week = Math.ceil(
        (Date.parse(s.sale_date) - Date.parse(HOLDOUT_START) + 86_400_000) / (7 * 86_400_000),
      );
      const past = [1, 2, 3, 4]
        .map((w) =>
          value.get(
            `${s.station_id}|${s.fuel_type_id}|${addDays(s.sale_date, -7 * (week + w - 1))}`,
          ),
        )
        .filter((v): v is number => v !== undefined);
      const forecast = past.reduce((a, b) => a + b, 0) / past.length;
      ape += Math.abs(forecast - s.litres_sold) / s.litres_sold;
      n++;
    }
    const mape = ape / n;
    expect(mape).toBeGreaterThan(0.06);
    expect(mape).toBeLessThan(0.16);
  });
});
