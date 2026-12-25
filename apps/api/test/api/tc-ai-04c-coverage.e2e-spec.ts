// P5-T7, P6-T5 TC-AI-04c (SRS 16.3 "count forecasts, priorities and risks without explanation":
// 0, 100% covered; AC-08), through HTTP, the real Nest app and the seeded PostgreSQL at the default day:
// - every forecast of the 40 series (API-10) has its factor sentences, an uncertain sentence exactly when
//   it is uncertain and a baseline note when it comes from similar stations;
// - every high-risk tank of API-09 has an alert with its FR-27 reason, and every tank without a risk
//   level has its station's data-unavailable reason.
// - every stop of a generated plan, whatever its risk level, every unserved fuel and every other note of the
//   plan has its sentence (Phase 6, P6-T5). Risk levels and priorities outside the plan have none in API-09.
import { CSRF_HEADER, CSRF_VALUE, Forecast, Network, PlanView } from '@venzini/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { useApiSuite } from '../support/api-suite';

const suite = useApiSuite();

async function getAs<T>(url: string, query: Record<string, string>, parse: (b: unknown) => T) {
  const res = await suite
    .http()
    .get(url)
    .query(query)
    .set('Cookie', await suite.loginAs('manager'));
  expect(res.status, `${url} ${JSON.stringify(query)}: ${JSON.stringify(res.body)}`).toBe(200);
  return parse(res.body);
}

const filled = (text: string | null | undefined) => typeof text === 'string' && text.trim() !== '';

let network: Network;
let forecasts: Forecast[];

beforeAll(async () => {
  network = await getAs('/api/v1/network', {}, (b) => Network.parse(b));
  forecasts = [];
  for (const s of network.stations)
    for (const t of s.tanks)
      forecasts.push(
        await getAs('/api/v1/forecasts', { station: s.station_id, fuel: t.fuel_type_id }, (b) =>
          Forecast.parse(b),
        ),
      );
});

describe('TC-AI-04c: forecasts and risk levels without an explanation', () => {
  it('0 of the 40 forecasts without an explanation', () => {
    expect(forecasts).toHaveLength(40);
    const unexplained = forecasts.filter(
      (f) =>
        f.factors.length === 0 ||
        !f.factors.every((x) => filled(x.explanation)) ||
        f.uncertain !== filled(f.uncertain_reason) ||
        (f.baseline === 'similar_stations' && !filled(f.baseline_note)),
    );
    expect(unexplained.map((f) => `${f.station_id} ${f.fuel_type_id}`)).toEqual([]);
  });

  it('0 high-risk tanks without their reason, 0 tanks without data and without a reason', () => {
    const tanks = network.stations.flatMap((s) => s.tanks.map((t) => ({ s, t })));
    const high = tanks.filter(({ t }) => t.risk_level === 'high');
    const unknown = tanks.filter(({ t }) => t.risk_level === null);
    expect(high.length).toBeGreaterThan(0);
    expect(unknown.length).toBeGreaterThan(0);
    const alertOf = (station: string, fuel: string) =>
      network.alerts.find((a) => a.station_id === station && a.fuel_type_id === fuel);
    const reasonOf = (station: string) =>
      network.data_unavailable.find((d) => d.station_id === station)?.reason;
    expect(
      high.filter(({ s, t }) => !filled(alertOf(s.station_id, t.fuel_type_id)?.reason)),
    ).toEqual([]);
    expect(unknown.filter(({ s }) => !filled(reasonOf(s.station_id)))).toEqual([]);
  });

  it('0 stops and 0 unserved fuels of a plan without a reason (FR-27, FR-38)', async () => {
    const plan = async () => {
      const res = await suite
        .http()
        .post('/api/v1/plans')
        .set(CSRF_HEADER, CSRF_VALUE)
        .set('Cookie', await suite.loginAs('manager'))
        .send({ delivery_day: '2026-11-03' });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return PlanView.parse(res.body);
    };
    const full = await plan();
    const stops = full.routes.flatMap((r) => r.stops);
    // Every risk level is in it, so the medium and low sentences are counted too.
    expect(new Set(stops.map((s) => s.risk_level))).toEqual(new Set(['high', 'medium', 'low']));
    expect(stops.filter((s) => !filled(s.reason))).toEqual([]);
    expect(full.data_unavailable.filter((d) => !filled(d.reason))).toEqual([]);

    // With one driver, stations are left unserved: the same count on a plan that has some.
    const off = await suite
      .http()
      .put('/api/v1/resources/2026-11-03')
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', await suite.loginAs('dispatcher'))
      .send({
        tankers: [],
        drivers: Array.from({ length: 5 }, (_, i) => ({
          driver_id: `D-0${i + 2}`,
          available: false,
        })),
        stock: [],
      });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    const short = await plan();
    expect(short.unserved.length).toBeGreaterThan(0);
    expect(short.unserved.filter((u) => !filled(u.reason))).toEqual([]);
    expect(short.routes.flatMap((r) => r.stops).filter((s) => !filled(s.reason))).toEqual([]);
  });
});
