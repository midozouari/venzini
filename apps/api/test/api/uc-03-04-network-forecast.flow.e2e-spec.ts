// P5-T7 flow test of UC-03 "View the network" into UC-04 "View the forecast" (Requirement Elicitation UC-03,
// UC-04; SRS FR-14 to FR-18, FR-24, FR-27, FR-85; SDD API-09, API-10, API-19), step by step through the real
// API and the seeded PostgreSQL, as the manager would on the default day (03 Nov 2026):
// log in → open the network → take the most urgent alert → open its forecast → open the totals.
// Level, hours, risk and litres must agree between API-09, API-10 and API-19.
import {
  displayDay,
  Forecast,
  ForecastTotals,
  formatLitres,
  Network,
  riskLevelFromHours,
  stockout,
} from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { shownHours } from '../../src/risk/network-view';
import { useApiSuite } from '../support/api-suite';

const suite = useApiSuite();

async function get(url: string, query: Record<string, string> = {}) {
  const res = await suite
    .http()
    .get(url)
    .query(query)
    .set('Cookie', await suite.loginAs('manager'));
  expect(res.status, `${url}: ${JSON.stringify(res.body)}`).toBe(200);
  return res.body as unknown;
}

describe('UC-03 → UC-04: the manager follows the most urgent alert to its forecast and the totals', () => {
  let network: Network;
  let alert: Network['alerts'][number];
  let station: Network['stations'][number];
  let tank: Network['stations'][number]['tanks'][number];
  let forecast: Forecast;

  it('1. the manager logs in (API-01)', async () => {
    expect(await suite.loginAs('manager')).toMatch(/=/);
  });

  it('2. opens the network: the default day and its alerts, shortest time first (API-09, FR-15)', async () => {
    network = Network.parse(await get('/api/v1/network'));
    expect(network.delivery_day).toBe('2026-11-03');
    expect(network.alerts.length).toBe(network.kpis.high_risk_stations);
    const hours = network.alerts.map((a) => a.hours_to_stockout);
    expect(hours).toEqual([...hours].sort((a, b) => a - b));
  });

  it('3. takes the most urgent alert: its tank on the map is high risk with the same hours', () => {
    alert = network.alerts[0]!;
    station = network.stations.find((s) => s.station_id === alert.station_id)!;
    tank = station.tanks.find((t) => t.fuel_type_id === alert.fuel_type_id)!;
    expect(`${alert.station_id} ${alert.fuel_type_id}`).toBe('ST014 DIESEL');
    expect(tank.risk_level).toBe('high');
    expect(station.risk_level).toBe('high');
    expect(tank.hours_to_stockout).toBe(alert.hours_to_stockout);
    expect(tank.current_level_l).not.toBeNull();
  });

  it('4. opens its forecast: the level and litres give the same hours, risk and reason (API-10, FR-27)', async () => {
    forecast = Forecast.parse(
      await get('/api/v1/forecasts', { station: alert.station_id, fuel: alert.fuel_type_id }),
    );
    expect(forecast.reference_date).toBe('2026-11-02');
    expect(forecast.daily[0]!.date).toBe(network.delivery_day);
    const level = tank.current_level_l!;
    const out = stockout(
      level,
      forecast.daily.map((d) => d.litres),
    )!;
    expect(shownHours(out.hours)).toBe(alert.hours_to_stockout);
    expect(riskLevelFromHours(out.hours)).toBe('high');
    expect(alert.reason).toBe(
      `${alert.station_id} is high risk: current Diesel stock covers ${Math.floor(out.hours)} hours of forecast demand.`,
    );
    const levelFactor = forecast.factors.find((f) => f.factor === 'current_tank_level')!;
    expect(levelFactor.explanation).toBe(
      `Current stock (${formatLitres(level)}) runs out on ${displayDay(forecast.daily[out.day - 1]!.date)} if no delivery arrives.`,
    );
  });

  it("5. opens the totals: its warehouse's totals are the sums of its stations' forecasts (API-19, FR-85)", async () => {
    const warehouse = station.serving_warehouse_id!;
    const totals = ForecastTotals.parse(
      await get('/api/v1/forecasts/totals', { level: 'warehouse', fuel: alert.fuel_type_id }),
    );
    expect(totals.reference_date).toBe(forecast.reference_date);
    const group = totals.groups.find((g) => g.warehouse_id === warehouse)!;
    const served = network.stations.filter((s) => s.serving_warehouse_id === warehouse);
    expect(served.map((s) => s.station_id)).toContain(alert.station_id);
    const theirs: Forecast[] = [];
    for (const s of served)
      theirs.push(
        s.station_id === alert.station_id
          ? forecast
          : Forecast.parse(
              await get('/api/v1/forecasts', { station: s.station_id, fuel: alert.fuel_type_id }),
            ),
      );
    expect(group.days.map((d) => d.date)).toEqual(forecast.daily.map((d) => d.date));
    group.days.forEach((d, i) => {
      expect(d.total_l, d.date).toBe(theirs.reduce((sum, f) => sum + f.daily[i]!.litres, 0));
      expect(d.total_l).toBeGreaterThanOrEqual(forecast.daily[i]!.litres);
    });
  });
});
