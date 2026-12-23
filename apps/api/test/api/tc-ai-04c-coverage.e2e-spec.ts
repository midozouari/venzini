// P5-T7 TC-AI-04c, Phase 5 part (SRS 16.3 "count forecasts, priorities and risks without explanation":
// 0, 100% covered; AC-08), through HTTP, the real Nest app and the seeded PostgreSQL at the default day:
// - every forecast of the 40 series (API-10) has its factor sentences, an uncertain sentence exactly when
//   it is uncertain and a baseline note when it comes from similar stations;
// - every high-risk tank of API-09 has an alert with its FR-27 reason, and every tank without a risk
//   level has its station's data-unavailable reason.
// Medium and low risk levels have no reason in API-09 yet: FR-27 asks for one per station in the plan,
// which Phase 6 gives (stop.reason, TPL-RISK-M and TPL-RISK-L). Priorities come with the plan too (Phase 6).
import { Forecast, Network } from '@venzini/contracts';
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

describe('TC-AI-04c: forecasts and risk levels without an explanation (Phase 5)', () => {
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

  it.todo('every medium- and low-risk station has a reason (FR-27): Phase 6, stop.reason');
});
