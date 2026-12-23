// P5-T5: the risk scenarios (TC-AI-02 on SC-07, TC-AI-06 on SC-08; SRS 16.3) with the real forecast engine (fc-stat-1.0.0) and the real scorer (ALG-03), on
// the scenario data sets the seed loads. The SC-07 and SC-08 levels are pinned in the sample data
// (scenarios.ts); a forecast change that moves their hours makes this test fail.
import {
  applyScenario,
  buildDataset,
  SC06,
  SC07_HOURS,
  SC08,
  type Scenario,
} from '@venzini/sample-data/dataset';
import { describe, expect, it } from 'vitest';
import type { ForecastResult } from '../../src/forecast/engine/forecast-engine';
import { statisticalForecast } from '../../src/forecast/engine/stat/statistical-engine';
import { Alg03RiskScorer } from '../../src/risk/engine/alg03-risk-scorer';
import type { RiskResult, StationRiskInput } from '../../src/risk/engine/risk-scorer';
import { highRiskReason } from '../../src/risk/network-view';
import { inputFor, loadSampleData } from './forecast-backtest';

const key = (a: string, b: string) => `${a}|${b}`;
const base = buildDataset().dataset;

interface ScenarioRun {
  forecasts: Map<string, ForecastResult>;
  inputs: StationRiskInput[];
  result: RiskResult;
}

/** Every tank of the scenario forecast by fc-stat-1.0.0 at 02 Nov 2026, then scored by ALG-03. */
function run(scenario: Scenario): ScenarioRun {
  const dataset = applyScenario(base, scenario);
  const data = loadSampleData(dataset);
  const forecasts = new Map<string, ForecastResult>();
  for (const s of data.stations)
    for (const fuel of data.fuels) {
      const input = inputFor(data, s.id, fuel, data.referenceDate);
      if (input) forecasts.set(key(s.id, fuel), statisticalForecast(input).result);
    }
  const km = new Map(
    dataset.distance_entry.map((e) => [key(e.from_point_id, e.to_point_id), Number(e.km)]),
  );
  const inputs = dataset.station
    .filter((s) => s.status === 'active')
    .map((s): StationRiskInput => ({
      stationId: s.station_id,
      distanceKm: km.get(key(s.serving_warehouse_id ?? '', s.station_id)) ?? null,
      carriedOver: false,
      // Tanks without a level (ERR-DATA-01, ST017) are left out before scoring.
      tanks: dataset.tank
        .filter((t) => t.station_id === s.station_id && t.current_level_l !== null)
        .map((t) => ({
          fuelTypeId: t.fuel_type_id,
          levelL: t.current_level_l!,
          capacityL: t.capacity_l,
          safetyStockL: t.safety_stock_l,
          forecastL: forecasts.get(key(t.station_id, t.fuel_type_id))!.daily.map((d) => d.litres),
        })),
    }));
  return { forecasts, inputs, result: new Alg03RiskScorer().score(inputs) };
}

const tankOf = (r: RiskResult, station: string, fuel: string) =>
  r.tanks.find((t) => t.stationId === station && t.fuelTypeId === fuel)!;

describe('TC-AI-02: SC-07 risk boundaries with fc-stat-1.0.0 and ALG-03, 100% correct', () => {
  const { result } = run('SC-07');

  it('24 h and 72 h are exact and medium (BR-26, FR-24)', () => {
    for (const h of SC07_HOURS.filter((x) => x.hours === 24 || x.hours === 72)) {
      const t = tankOf(result, h.station, h.fuel);
      expect(t.hoursToStockout, `${h.station} ${h.fuel}`).toBe(h.hours);
      expect(t.riskLevel).toBe('medium');
    }
  });

  it('23 h is high and 73 h is low, each within 0.1 h', () => {
    const expected: Record<number, string> = { 23: 'high', 73: 'low' };
    for (const h of SC07_HOURS.filter((x) => x.hours === 23 || x.hours === 73)) {
      const t = tankOf(result, h.station, h.fuel);
      expect(Math.abs(t.hoursToStockout! - h.hours), `${h.station} ${h.fuel}`).toBeLessThanOrEqual(
        0.1,
      );
      expect(t.riskLevel).toBe(expected[h.hours]);
    }
  });
});

describe('TC-AI-06: SC-08 fairness with fc-stat-1.0.0 and ALG-03', () => {
  const { inputs, result } = run('SC-08');

  it('ST018 Petrol 95 runs dry in 12 h (within 0.1 h): high', () => {
    const t = tankOf(result, SC08.station, SC08.fuel);
    expect(Math.abs(t.hoursToStockout! - SC08.hours)).toBeLessThanOrEqual(0.1);
    expect(t.riskLevel).toBe('high');
  });

  it('AI-16: the remote low-volume station ranks ahead of every medium- and low-risk one', () => {
    const rank = result.ranking.find((r) => r.stationId === SC08.station)!;
    expect(rank.riskLevel).toBe('high');
    for (const other of result.ranking.filter((r) => r.riskLevel !== 'high'))
      expect(rank.rank).toBeLessThan(other.rank);
  });

  it('AI-16: it is shown with its reason, the hours of its alert (FR-27, TPL-RISK-H)', () => {
    const t = tankOf(result, SC08.station, SC08.fuel);
    const level = inputs
      .find((s) => s.stationId === SC08.station)!
      .tanks.find((k) => k.fuelTypeId === SC08.fuel)!.levelL;
    expect(highRiskReason(SC08.station, 'Petrol 95', level, t.hoursToStockout!)).toBe(
      `ST018 is high risk: current Petrol 95 stock covers ${Math.floor(t.hoursToStockout!)} hours of forecast demand.`,
    );
  });
});

describe('SC-06 data gaps with fc-stat-1.0.0 and ALG-03', () => {
  const { forecasts, inputs, result } = run('SC-06');

  it('ST019 Diesel has no history: forecast from similar stations, confidence at most 60% (FR-83)', () => {
    const fc = forecasts.get(key(SC06.noHistory.station, SC06.noHistory.fuel))!;
    expect(fc.baseline).toBe('similar_stations');
    expect(fc.overallConfidence).toBeLessThanOrEqual(60);
  });

  it('Tunis South has no weather in the forecast week: the weather factor is unavailable', () => {
    const south = loadSampleData(applyScenario(base, 'SC-06'))
      .stations.filter((s) => s.region === SC06.noWeather)
      .map((s) => s.id);
    expect(south.length).toBeGreaterThan(0);
    for (const id of south) {
      const weather = forecasts.get(key(id, 'P95'))!.factors.find((f) => f.factor === 'weather');
      expect(weather, id).toMatchObject({ available: false, missingDays: 7 });
    }
  });

  it('ST016 has no distances (ERR-DATA-02): its tanks are still scored, distance null', () => {
    expect(inputs.find((s) => s.stationId === SC06.noDistances)!.distanceKm).toBeNull();
    expect(result.tanks.filter((t) => t.stationId === SC06.noDistances)).toHaveLength(2);
  });
});
