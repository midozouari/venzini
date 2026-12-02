// P2-T6: scenario sets SC-01 to SC-08 (SRS 16.1, SDD 8.2) as overlays on the base data set.
import { beforeAll, describe, expect, it } from 'vitest';
import { buildState } from '../fixtures';
import { hoursToStockout } from '../planning';
import { buildDataset, datasetHash } from './build';
import {
  applyScenario,
  isScenario,
  SC02_UNAVAILABLE,
  SC04_DETOUR,
  SC04_FAR,
  SC04_WINDOWS,
  SC06,
  SC07_CONFIDENCE,
  SC07_HOURS,
  SC08,
  SCENARIOS,
} from './scenarios';
import type { Dataset } from './types';

let base: Dataset;
const demoDay = <T extends { resource_version_id: string }>(rows: T[]): T[] =>
  rows.filter((r) => r.resource_version_id === 'RV-0192');

beforeAll(() => {
  base = buildDataset().dataset;
}, 60_000);

function hoursOf(d: Dataset, station: string, fuel: string): number | null {
  const tank = d.tank.find((t) => t.station_id === station && t.fuel_type_id === fuel)!;
  const fc = d.forecast.find((f) => f.station_id === station && f.fuel_type_id === fuel)!;
  const demand = (fc.daily_values as { litres: number }[]).map((v) => v.litres);
  return hoursToStockout(tank.current_level_l!, demand);
}

describe('scenario sets', () => {
  it('knows SC-01 to SC-08 and the SC-03 variants', () => {
    expect(SCENARIOS).toContain('SC-08');
    expect(isScenario('SC-03b')).toBe(true);
    expect(isScenario('SC-09')).toBe(false);
  });

  it('never changes the base set, and keeps it for SC-01 and SC-05', () => {
    const before = datasetHash(base);
    for (const s of SCENARIOS) applyScenario(base, s);
    expect(datasetHash(base)).toBe(before);
    expect(applyScenario(base, 'SC-01')).toBe(base);
    expect(applyScenario(base, 'SC-05')).toBe(base);
  });

  it('drops the demo-day plan in SC-02 to SC-08 except SC-05', () => {
    for (const s of SCENARIOS.filter((x) => !['SC-01', 'SC-05'].includes(x))) {
      const d = applyScenario(base, s);
      expect(
        d.plan.some((p) => p.delivery_day === '2026-11-03'),
        s,
      ).toBe(false);
      expect(d.route.length, s).toBe(base.route.filter((r) => r.plan_id !== 'PL-2211').length);
      expect(d.decision_log_entry).toEqual(base.decision_log_entry);
    }
  });

  it('SC-02: leaves tanker capacity at about 60% of the demo day’s demand', () => {
    const d = applyScenario(base, 'SC-02');
    const available = demoDay(d.tanker_availability).filter((a) => a.available);
    expect(available.map((a) => a.tanker_id)).not.toEqual(expect.arrayContaining(SC02_UNAVAILABLE));
    const capacity = available
      .map((a) => d.tanker.find((t) => t.tanker_id === a.tanker_id)!.capacity_l)
      .reduce((a, b) => a + b, 0);
    const demand = [...buildState().ctx.tanks.values()].reduce(
      (a, t) => a + (t.needs ? t.quantity : 0),
      0,
    );
    expect(capacity / demand).toBeGreaterThan(0.54);
    expect(capacity / demand).toBeLessThan(0.66);
  });

  it('SC-03a/b/c: no driver, no tanker, then an empty warehouse; SC-03 is SC-03a', () => {
    expect(
      demoDay(applyScenario(base, 'SC-03a').driver_availability).every((a) => !a.available),
    ).toBe(true);
    expect(
      demoDay(applyScenario(base, 'SC-03b').tanker_availability).every((a) => !a.available),
    ).toBe(true);
    const c = demoDay(applyScenario(base, 'SC-03c').warehouse_stock);
    expect(c.filter((s) => s.warehouse_id === 'WH-SUD').every((s) => s.stock_l === 0)).toBe(true);
    expect(c.filter((s) => s.warehouse_id !== 'WH-SUD').every((s) => s.stock_l > 0)).toBe(true);
    expect(datasetHash(applyScenario(base, 'SC-03'))).toBe(
      datasetHash(applyScenario(base, 'SC-03a')),
    );
    // Only the demo day changes: past days stay as they were.
    expect(
      applyScenario(base, 'SC-03b').tanker_availability.filter(
        (a) => a.resource_version_id !== 'RV-0192',
      ),
    ).toEqual(base.tanker_availability.filter((a) => a.resource_version_id !== 'RV-0192'));
  });

  it('SC-04: two-hour windows and longer distances for outlying stations', () => {
    const d = applyScenario(base, 'SC-04');
    for (const [id, [open, close]] of Object.entries(SC04_WINDOWS))
      expect(d.station.find((s) => s.station_id === id)).toMatchObject({
        window_open: open,
        window_close: close,
      });
    const key = (e: { from_point_id: string; to_point_id: string }) =>
      `${e.from_point_id}|${e.to_point_id}`;
    const before = new Map(base.distance_entry.map((e) => [key(e), e]));
    for (const e of d.distance_entry) {
      const b = before.get(key(e))!;
      const far = SC04_FAR.includes(e.from_point_id) || SC04_FAR.includes(e.to_point_id);
      expect(e.km).toBeCloseTo(far ? b.km * SC04_DETOUR : b.km, 1);
    }
  });

  it('SC-06: a pair with no history, missing forecast-week weather and a station without distances', () => {
    const d = applyScenario(base, 'SC-06');
    const { station, fuel } = SC06.noHistory;
    expect(
      d.sales_history.filter((s) => s.station_id === station && s.fuel_type_id === fuel),
    ).toEqual([]);
    expect(d.forecast.some((f) => f.station_id === station && f.fuel_type_id === fuel)).toBe(false);
    expect(
      d.external_factor.filter(
        (e) => e.kind === 'weather' && e.area === SC06.noWeather && e.factor_date > '2026-11-02',
      ),
    ).toEqual([]);
    expect(
      d.distance_entry.some(
        (e) => e.from_point_id === SC06.noDistances || e.to_point_id === SC06.noDistances,
      ),
    ).toBe(false);
    expect(d.distance_entry.length).toBe(506 - 2 * 22);
  });

  it('SC-07: 23, 24, 72 and 73 hours to stockout, and confidence 69% and 70%', () => {
    const d = applyScenario(base, 'SC-07');
    for (const h of SC07_HOURS) {
      const hours = hoursOf(d, h.station, h.fuel)!;
      expect(Math.round(hours * 10) / 10, `${h.station} ${h.fuel}`).toBe(h.hours);
      const tank = d.tank.find((t) => t.station_id === h.station && t.fuel_type_id === h.fuel)!;
      expect(tank.current_level_l).toBeLessThanOrEqual(tank.capacity_l);
    }
    for (const c of SC07_CONFIDENCE) {
      const fc = d.forecast.find((f) => f.station_id === c.station && f.fuel_type_id === c.fuel)!;
      const days = fc.daily_values as { confidence: number }[];
      expect(fc.overall_confidence).toBe(c.confidence);
      expect(Math.min(...days.map((v) => v.confidence))).toBe(c.confidence);
    }
  });

  it('SC-08: the remote low-volume station is at high risk', () => {
    const d = applyScenario(base, 'SC-08');
    const hours = hoursOf(d, SC08.station, SC08.fuel)!;
    expect(Math.round(hours)).toBe(SC08.hours);
    expect(d.station.find((s) => s.station_id === SC08.station)).toBeDefined();
  });
});
