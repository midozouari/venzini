// P6-T5 TC-AI-04b on the seeded plans: every number and name in the sentences of a plan exists in the data.
// The draft of 03 Nov (PL-2211): the FR-27 reason of each stop, the FR-38 reason of each unserved fuel and
// the sentences made from plan.notes, each worked out again from the seed's tanks, forecasts and tankers.
import { formatLitres, PlanNotes, stockout, TEMPLATES, type TemplateId } from '@venzini/contracts';
import { buildDataset, type Dataset } from '@venzini/sample-data/dataset';
import { beforeAll, describe, expect, it } from 'vitest';
import { unservedReason } from '../../src/explanation/plan-reasons';
import { dataUnavailableReason, stopReason } from '../../src/explanation/risk-reasons';

const PLAN = 'PL-2211';
let d: Dataset;
beforeAll(() => {
  d = buildDataset().dataset;
}, 60_000);

const fuelName = (id: string) => d.fuel_type.find((f) => f.fuel_type_id === id)!.name;

/** The blanks of a sentence, or null when it is not this template. */
function blanksOf(id: TemplateId, sentence: string): Record<string, string> | null {
  const source = TEMPLATES[id]
    .split(/(\{\w+\})/)
    .map((p) =>
      /^\{\w+\}$/.test(p) ? `(?<${p.slice(1, -1)}>.+?)` : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    )
    .join('');
  const m = new RegExp(`^${source}$`).exec(sentence);
  return m ? { ...m.groups } : null;
}

/** The tanks of a station that have a level: litres, demand and time to stockout (Eq. 13 and 14). */
function tanksOf(stationId: string) {
  return d.tank.flatMap((t) => {
    if (t.station_id !== stationId || t.current_level_l === null) return [];
    const forecast = d.forecast.find(
      (f) => f.station_id === stationId && f.fuel_type_id === t.fuel_type_id,
    )!;
    const demand = (forecast.daily_values as { litres: number }[]).map((x) => x.litres);
    const week = demand.reduce((a, b) => a + b, 0);
    const refill = Math.min(
      t.safety_stock_l + week - t.current_level_l,
      t.capacity_l - t.current_level_l,
    );
    return [
      {
        fuel: t.fuel_type_id,
        level: t.current_level_l,
        hours: stockout(t.current_level_l, demand)?.hours ?? null,
        refill: Math.max(0, Math.floor(refill / 100) * 100),
      },
    ];
  });
}

const urgent = (stationId: string) =>
  tanksOf(stationId).sort((a, b) => (a.hours ?? Infinity) - (b.hours ?? Infinity))[0]!;

describe('TC-AI-04b: every number of every plan sentence is in the data', () => {
  it('each stop of the draft: the station, its most urgent fuel and its hours, rounded down', () => {
    const stops = d.stop.filter((s) => s.plan_id === PLAN);
    expect(stops).toHaveLength(17);
    const used = new Set<string>();
    for (const s of stops) {
      const tank = urgent(s.station_id);
      const ids = ['TPL-RISK-H', 'TPL-RISK-M', 'TPL-RISK-L'] as const;
      const id = ids.find((x) => blanksOf(x, s.reason))!;
      expect(id, s.reason).toBe(`TPL-RISK-${s.risk_level.charAt(0).toUpperCase()}`);
      used.add(id);
      const blanks = blanksOf(id, s.reason)!;
      expect(blanks.station).toBe(s.station_id);
      expect(blanks.fuel).toBe(fuelName(tank.fuel));
      if (id !== 'TPL-RISK-L') expect(blanks.hours).toBe(String(Math.floor(tank.hours!)));
      expect(s.hours_to_stockout).toBe(
        tank.hours === null ? null : Math.floor(tank.hours * 10) / 10,
      );
      // The API's own sentence from the same data is the same text.
      expect(
        stopReason({
          stationId: s.station_id,
          riskLevel: s.risk_level,
          hours: tank.hours,
          fuelName: fuelName(tank.fuel),
          levelL: tank.level,
        }),
      ).toBe(s.reason);
    }
    expect([...used].sort((a, b) => a.localeCompare(b))).toEqual([
      'TPL-RISK-H',
      'TPL-RISK-L',
      'TPL-RISK-M',
    ]);
  });

  it('each unserved fuel of the draft: the litres needed and the litres left on the tankers', () => {
    const unserved = d.plan.find((p) => p.plan_id === PLAN)!.unserved as {
      station_id: string;
      fuel_type_id: string;
      reason: string;
    }[];
    expect(unserved).toHaveLength(2);
    for (const u of unserved) {
      const warehouseId = d.station.find(
        (s) => s.station_id === u.station_id,
      )!.serving_warehouse_id!;
      const tankers = d.tanker.filter((t) => t.home_warehouse_id === warehouseId);
      const free = d.route
        .filter((r) => r.plan_id === PLAN)
        .flatMap((r) =>
          tankers.filter((t) => t.tanker_id === r.tanker_id).map((t) => t.capacity_l - r.litres),
        );
      const needL = tanksOf(u.station_id).reduce((a, t) => a + t.refill, 0);
      const maxFreeL = Math.max(...free);
      const code = needL > maxFreeL ? 'capacity' : 'compartments';
      expect(u.reason).toBe(
        unservedReason({ code, warehouseId, needL, maxFreeL }, fuelName(u.fuel_type_id)),
      );
      if (code === 'capacity') expect(u.reason).toContain(formatLitres(needL));
    }
  });

  it('the notes of the draft: the confidences and the missing tank levels', () => {
    const notes = PlanNotes.parse(d.plan.find((p) => p.plan_id === PLAN)!.notes);
    expect(notes.fallback_forecast.length).toBeGreaterThan(0);
    for (const n of notes.fallback_forecast)
      expect(
        d.forecast.find((f) => f.station_id === n.station_id && f.fuel_type_id === n.fuel_type_id),
      ).toMatchObject({ baseline: 'similar_stations', overall_confidence: n.confidence });
    const missing = d.tank.filter((t) => t.current_level_l === null);
    expect(
      notes.data_unavailable.flatMap((n) => n.missing.map((m) => [n.station_id, m.fuel_type_id])),
    ).toEqual(missing.map((t) => [t.station_id, t.fuel_type_id]));
    const [n] = notes.data_unavailable;
    expect(
      dataUnavailableReason(
        n!.missing.map((m) => ({ fuel: fuelName(m.fuel_type_id), what: m.what })),
        n!.tank_count,
      ),
    ).toBe('No tank level');
  });
});
