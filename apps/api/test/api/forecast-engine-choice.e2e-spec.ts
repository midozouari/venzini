// P9-T5: API-10 with the default engine, fc-auto-1.0.0. Each forecast carries the version really used, both
// versions are found again when stored, and the sentences of the model claim only what it knows.
import { Forecast } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { useApiSuite } from '../support/api-suite';

const suite = useApiSuite();

async function forecastOf(station: string, fuel: string): Promise<Forecast> {
  const res = await suite
    .http()
    .get('/api/v1/forecasts')
    .query({ station, fuel })
    .set('Cookie', await suite.loginAs('manager'));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Forecast.parse(res.body);
}

/** The stored versions of a tank at the latest reference date, without the seeded fc-sim rows. */
async function storedVersions(station: string, fuel: string): Promise<string[]> {
  const { rows } = await suite.db.query<{ model_version: string }>(
    `SELECT model_version FROM forecast WHERE station_id = $1 AND fuel_type_id = $2
        AND reference_date = '2026-11-02' AND model_version <> 'fc-sim-1.1.0'`,
    [station, fuel],
  );
  return rows.map((r) => r.model_version);
}

describe('API-10 with fc-auto-1.0.0', () => {
  it.each([
    ['ST014', 'P95', 'fc-ml-1.0.0', 'the model was clearly better'],
    ['ST001', 'DIESEL', 'fc-stat-1.0.0', 'the formula was better'],
    ['ST012', 'DIESEL', 'fc-stat-1.0.0', 'days without sales'],
    ['ST020', 'P95', 'fc-stat-1.0.0', 'a short history'],
  ])('%s %s uses %s (%s), stored once and found again', async (station, fuel, version) => {
    const first = await forecastOf(station, fuel);
    expect(first.model_version).toBe(version);
    expect(await forecastOf(station, fuel)).toEqual(first);
    expect(await storedVersions(station, fuel)).toEqual([version]);
  });

  it('the sentences of the model: temperature and time of the year, never rain or months', async () => {
    const f = await forecastOf('ST014', 'P95');
    const text = (name: string) => f.factors.find((x) => x.factor === name)!.explanation;
    expect(text('seasonality')).toMatch(/^The time of the year /);
    expect(text('weather')).toMatch(/^(A temperature of|The temperature) /);
    expect(text('previous_orders')).toBe('Previous orders are not used in this forecast yet.');
    expect(f.factors.map((x) => x.explanation).join(' ')).not.toMatch(/rain|hot/i);
    // The confidence follows the same rules as before: 2 of the 7 days have no weather.
    expect(f.uncertain_reason).toBe('Confidence is 62%: weather data is missing for 2 of 7 days.');
  });
});
