// P6-T5 the routing problem built from the day's data (white box, no database): the order and hours of a later
// delivery day, the carry-over key, missing data, availability and the data version.
import { describe, expect, it } from 'vitest';
import type { TankForecast } from '../forecast/forecast.service';
import { Alg03RiskScorer } from '../risk/engine/alg03-risk-scorer';
import { FC, inputsOf, station, tankForecasts, version } from '../testing/planning-kit';
import { dataVersion, lastPlanDay, type PlanningInputs, planningProblem } from './planning-problem';

const DAY1 = '2026-11-03';
const build = (inputs: PlanningInputs, forecasts: TankForecast[] = tankForecasts(inputs)) =>
  planningProblem(inputs, inputs.resources!, forecasts, new Alg03RiskScorer());
const order = (p: ReturnType<typeof build>) => p.problem.stations.map((s) => s.stationId);

describe('planningProblem: the first forecast day', () => {
  // 2,400 L a day = 100 L an hour, so a level of 1,000 L lasts 10 hours.
  const inputs = inputsOf({ stations: [station('A', { P95: 5000 }), station('B', { P95: 1000 })] });
  const planning = build(inputs);

  it('ranks by ALG-03 and counts the stockout from 00:00 of the day', () => {
    expect(order(planning)).toEqual(['B', 'A']);
    const [b, a] = planning.problem.stations;
    expect(b).toMatchObject({ rank: 1, riskLevel: 'high', hoursToStockout: 10, stockoutMin: 600 });
    expect(a).toMatchObject({ rank: 2, riskLevel: 'medium', hoursToStockout: 50 });
    expect(b).toMatchObject({ windowOpenMin: 360, windowCloseMin: 1110 });
    expect(b!.fuels[0]).toMatchObject({ levelL: 1000, requestedL: 17_800, forecastL: FC });
  });

  it('shows the same rank, risk and hours, with the tank that explains them', () => {
    expect(planning.shown.get('B')).toMatchObject({
      rank: 1,
      riskLevel: 'high',
      hoursToStockout: 10,
      urgent: { fuelTypeId: 'P95', levelL: 1000 },
    });
  });
});

describe('planningProblem: a later delivery day (Entry 119)', () => {
  const stations = [station('A', { P95: 6000 }), station('B', { P95: 3000 })];

  it('counts the routing hours from that day and keeps the shown hours of API-09', () => {
    const p = build(inputsOf({ stations, day: '2026-11-04' }));
    // B: 30 h from 03 Nov 00:00 = 6 h from 04 Nov 00:00: high on that day, shown as medium, 30 h.
    expect(p.problem.stations[0]).toMatchObject({
      stationId: 'B',
      riskLevel: 'high',
      hoursToStockout: 6,
      stockoutMin: 360,
    });
    expect(p.problem.stations[0]!.fuels[0]).toMatchObject({
      riskLevel: 'high',
      hoursToStockout: 6,
    });
    expect(p.shown.get('B')).toMatchObject({ riskLevel: 'medium', hoursToStockout: 30 });
  });

  it('a tank already empty by then is already a stockout, the longest empty first', () => {
    const p = build(inputsOf({ stations, day: '2026-11-06' }));
    expect(p.problem.stations.map((s) => [s.stationId, s.stockoutMin, s.riskLevel])).toEqual([
      ['B', -42 * 60, 'high'],
      ['A', -12 * 60, 'high'],
    ]);
  });

  it('the requested litres do not depend on the day: the level is only known now', () => {
    const litres = (day: string) =>
      build(inputsOf({ stations, day })).problem.stations.map((s) => s.fuels[0]!.requestedL);
    expect(litres('2026-11-09')).toEqual(litres(DAY1));
  });

  it('a carried-over station passes the others of its risk level on that day, never a higher one', () => {
    const carriedOver = new Set(['A']);
    // 03 Nov: both medium (60 h, 30 h), so A goes first. 04 Nov: B is high (6 h), so B goes first.
    expect(order(build(inputsOf({ stations })))).toEqual(['B', 'A']);
    expect(order(build(inputsOf({ stations, carriedOver })))).toEqual(['A', 'B']);
    expect(order(build(inputsOf({ stations, carriedOver, day: '2026-11-04' })))).toEqual([
      'B',
      'A',
    ]);
  });

  it('allows the 7 forecast days', () => {
    expect(lastPlanDay(DAY1)).toBe('2026-11-09');
  });
});

describe('planningProblem: missing data and availability', () => {
  it('leaves out a tank without a level or forecast and still plans the other one', () => {
    const inputs = inputsOf({
      stations: [
        station('A', { P95: null, DIESEL: 1000 }),
        station('B', { P95: 1000, DIESEL: 1000 }),
        station('C', { P95: null, DIESEL: null }),
      ],
    });
    const forecasts = tankForecasts(inputs).map((f): TankForecast =>
      f.stationId === 'B' && f.fuelTypeId === 'DIESEL'
        ? { stationId: 'B', fuelTypeId: 'DIESEL', forecastL: null }
        : f,
    );
    const p = build(inputs, forecasts);
    expect(
      p.problem.stations.map((s) => s.fuels.map((f) => `${s.stationId} ${f.fuelTypeId}`)),
    ).toEqual([['A DIESEL'], ['B P95']]);
    expect(p.dataUnavailable).toEqual([
      { station_id: 'A', tank_count: 2, missing: [{ fuel_type_id: 'P95', what: 'tank_level' }] },
      { station_id: 'B', tank_count: 2, missing: [{ fuel_type_id: 'DIESEL', what: 'forecast' }] },
      {
        station_id: 'C',
        tank_count: 2,
        missing: [
          { fuel_type_id: 'P95', what: 'tank_level' },
          { fuel_type_id: 'DIESEL', what: 'tank_level' },
        ],
      },
    ]);
  });

  it('keeps a station without distances, out of the matrix (ERR-DATA-02)', () => {
    const inputs = inputsOf({
      stations: [station('A', { P95: 1000 }), station('B', { P95: 1000 })],
    });
    const p = build({
      ...inputs,
      distances: inputs.distances.filter((d) => d.from_point_id !== 'B' && d.to_point_id !== 'B'),
    });
    expect(p.problem.matrix.points).toEqual(['W1', 'A']);
    expect(p.problem.matrix.kmHundredths).toEqual([
      [0, 1000],
      [1000, 0],
    ]);
    expect(order(p)).toEqual(['A', 'B']);
  });

  it('uses only active and available tankers and drivers', () => {
    const inputs = inputsOf({ stations: [station('A', { P95: 1000 })] });
    const t = inputs.tankers[0]!;
    const d = inputs.drivers[0]!;
    const resources = version({
      tankers: { T1: true, T2: false, T3: true },
      drivers: { D1: true },
    });
    const p = build({
      ...inputs,
      resources,
      tankers: [t, { ...t, tanker_id: 'T2' }, { ...t, tanker_id: 'T3', status: 'inactive' }],
      drivers: [d, { ...d, driver_id: 'D2' }],
    });
    expect(p.problem.tankers.map((x) => x.tankerId)).toEqual(['T1']);
    expect(p.problem.drivers.map((x) => x.driverId)).toEqual(['D1']);
  });
});

describe('dataVersion (TBL-18)', () => {
  const inputs = inputsOf({ stations: [station('A', { P95: 1000 }), station('B', { P95: 1000 })] });
  const forecasts = tankForecasts(inputs);

  it('fits the column, is stable, and does not depend on the order of the distances', () => {
    const v = dataVersion(inputs, forecasts);
    expect(v).toMatch(/^dv-[0-9a-f]{32}$/);
    expect(dataVersion({ ...inputs, distances: [...inputs.distances].reverse() }, forecasts)).toBe(
      v,
    );
  });

  it('changes with a level or a forecast, not with the resources (they have their own version)', () => {
    const v = dataVersion(inputs, forecasts);
    const level = { ...inputs, stations: [station('A', { P95: 1100 }), inputs.stations[1]!] };
    expect(dataVersion(level, forecasts)).not.toBe(v);
    const other = forecasts.map((f) => ({ ...f, forecastId: 'FC-other' })) as TankForecast[];
    expect(dataVersion(inputs, other)).not.toBe(v);
    expect(dataVersion({ ...inputs, resources: null }, forecasts)).toBe(v);
  });
});

describe('planningProblem: what the manager fixed or rejected (P7)', () => {
  const inputs = inputsOf({
    stations: [
      station('A', { P95: 5000 }),
      station('B', { P95: 1000, DIESEL: 30_000 }),
      station('C', { P95: 9000 }),
    ],
  });
  const fixed = (station_id: string, fuel_type_id: string, litres: number) => ({
    station_id,
    fuel_type_id,
    litres,
    recommended_l: 0,
    edit_id: 'E-1',
  });
  const withConstraints = (constraints: Parameters<typeof planningProblem>[4]) =>
    planningProblem(
      inputs,
      inputs.resources!,
      tankForecasts(inputs),
      new Alg03RiskScorer(),
      constraints,
    );

  it('fixes litres beside the request, also for a full tank that asks for nothing', () => {
    const { problem } = withConstraints({
      fixed: [fixed('B', 'P95', 7001), fixed('B', 'DIESEL', 0)],
      rejected: [],
    });
    const b = problem.stations.find((s) => s.stationId === 'B')!;
    expect(b.fuels.map((f) => [f.fuelTypeId, f.requestedL, f.fixedL])).toEqual([
      ['DIESEL', expect.any(Number), 0],
      ['P95', 17_800, 7001],
    ]);
    // Nothing else changes, and no other fuel has the key at all.
    const plain = build(inputs).problem;
    const others = (p: typeof problem) => p.stations.filter((s) => s.stationId !== 'B');
    expect(others(problem)).toStrictEqual(others(plain));
  });

  it('keeps a station that needs no fuel any more, for its fixed litres only', () => {
    const full = inputsOf({
      stations: [station('A', { P95: 5000 }), station('B', { P95: 21_000 })],
    });
    const problemOf = (constraints: Parameters<typeof planningProblem>[4]) =>
      planningProblem(
        full,
        full.resources!,
        tankForecasts(full),
        new Alg03RiskScorer(),
        constraints,
      ).problem.stations;
    const ids = (litres: number) =>
      problemOf({ fixed: [fixed('B', 'P95', litres)], rejected: [] }).map((s) => s.stationId);
    expect(problemOf({ fixed: [], rejected: [] }).map((s) => s.stationId)).toEqual(['A']);
    expect(ids(0)).toEqual(['A']);
    expect(ids(500)).toEqual(['A', 'B']);
    const [, b] = problemOf({ fixed: [fixed('B', 'P95', 500)], rejected: [] });
    expect(b).toMatchObject({ rank: 2, fuels: [{ requestedL: 0, fixedL: 500, levelL: 21_000 }] });
    // Without a level or a forecast nothing can be said about the tank.
    expect(problemOf({ fixed: [fixed('X', 'P95', 500)], rejected: [] })).toHaveLength(1);
  });

  it('a rejected station leaves after the ranking: the other ranks do not move', () => {
    const rejected = [
      {
        station_id: 'A',
        risk_level: 'medium' as const,
        hours_to_stockout: 50,
        fuel_type_ids: ['P95'],
      },
    ];
    const { problem } = withConstraints({ fixed: [], rejected });
    expect(problem.stations.map((s) => [s.stationId, s.rank])).toEqual([
      ['B', 1],
      ['C', 3],
    ]);
  });
});
