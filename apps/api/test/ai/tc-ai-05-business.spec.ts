// TC-AI-05: the 28-day simulation itself is right. Its results have no gate (docs/ai-evaluation.md).
import { describe, expect, it } from 'vitest';
import { baselinePlan, type EveningStation } from './business-baseline';
import {
  DAYS,
  type Evening,
  forecastsOf,
  measures,
  median,
  POLICIES,
  simTanks,
  type Simulation,
  simulate,
} from './business-simulation';
import { DAY_MIN, simulateDay, startTotals } from './business-tanks';
import { boundEngine } from './forecast-evaluation';

const FEW_DAYS = DAYS.slice(0, 3);

describe('a tank, by hand', () => {
  it('100 L, 1 L sold a minute, 500 L at minute 200', () => {
    const tank = { key: 'T', capacityL: 1000, startL: 100, targetL: 50, demandL: [1440] };
    const t = startTotals(tank);
    expect(simulateDay(tank, t, 0, new Map([[200, 500]]))).toBe(600);
    // Empty from minute 100 to 200, then from 700 to the end of the day.
    expect(t).toMatchObject({ level: 0, deliveredL: 500, timesEmpty: 2, emptyMin: 100 + 740 });
    expect(t.lost / DAY_MIN).toBe(840);
    // At the start of each minute: 100 … 1, then 500 … 1; above 50 L: 50 … 1, then 450 … 1.
    expect(t.levelSum / DAY_MIN).toBe(5050 + 125_250);
    expect(t.aboveSum / DAY_MIN).toBe(1275 + 101_475);
  });

  it('refuses a delivery above the capacity', () => {
    const tank = { key: 'T', capacityL: 1000, startL: 900, targetL: 0, demandL: [0] };
    expect(() => simulateDay(tank, startTotals(tank), 0, new Map([[0, 200]]))).toThrow('capacity');
  });
});

describe('the baselines, by hand on 2 stations', () => {
  // S1 is the most urgent (1,000 of 2,000 L). S3 is above its safety stock, so it is not due.
  const station = (
    stationId: string,
    fuelTypeId: string,
    levelL: number,
    capacityL: number,
  ): EveningStation => ({
    stationId,
    windowOpenMin: 300,
    windowCloseMin: 1200,
    tanks: [{ fuelTypeId, levelL, capacityL, safetyStockL: 2000 }],
  });
  const stations = [
    station('S2', 'G', 1900, 14_000),
    station('S1', 'F', 1000, 9000),
    station('S3', 'F', 2000, 9000),
  ];
  const resources = {
    warehouses: [
      {
        warehouseId: 'W',
        stock: [
          { fuelTypeId: 'F', stockL: 50_000 },
          { fuelTypeId: 'G', stockL: 50_000 },
        ],
      },
    ],
    tankers: [
      {
        tankerId: 'T',
        homeWarehouseId: 'W',
        compartments: [
          { position: 1, sizeL: 10_000 },
          { position: 2, sizeL: 10_000 },
        ],
        consumptionLPerKm: 0.5,
      },
    ],
    drivers: [{ driverId: 'D', homeWarehouseId: 'W' }],
    matrix: {
      points: ['W', 'S1', 'S2', 'S3'],
      kmHundredths: [
        [0, 1000, 2000, 100],
        [1000, 0, 500, 100],
        [2000, 500, 0, 100],
        [100, 100, 100, 0],
      ],
      minutes: [
        [0, 12, 24, 1],
        [12, 0, 6, 1],
        [24, 6, 0, 1],
        [1, 1, 1, 0],
      ],
    },
    params: { unloadingBaseMin: 15, unloadingMinPer1000L: 3, fuelPriceUsdPerL: 2 },
  };
  const trips = (kind: 'A' | 'B') => {
    const { result } = baselinePlan(kind, stations, resources);
    return result.routes.map((r) => ({
      no: r.tripNo,
      stops: r.stops.map((s) => `${s.stationId} ${s.quantities[0]!.litres} L at ${s.arrivalMin}`),
      back: r.returnMin,
      km: r.kmHundredths / 100,
      usd: r.cost!.storedUsd,
    }));
  };

  it('A: one station per trip, refilled to capacity', () => {
    expect(trips('A')).toEqual([
      // 05:00 + 12 min; 15 + 24 min to unload; 12 min back.
      { no: 1, stops: ['S1 8000 L at 312'], back: 363, km: 20, usd: 20 },
      // 30 min to reload, 24 min; 15 + 36.3 → 52 min to unload; 24 min back.
      { no: 2, stops: ['S2 12100 L at 417'], back: 493, km: 40, usd: 40 },
    ]);
  });

  it('B: on to the next due station with the compartment left', () => {
    expect(trips('B')).toEqual([
      // 351 + 6 min; only 10,000 L fit beside S1's fuel: 45 min to unload; 24 min back.
      { no: 1, stops: ['S1 8000 L at 312', 'S2 10000 L at 357'], back: 426, km: 35, usd: 35 },
    ]);
  });
});

describe('the baselines, by hand on 2 warehouses', () => {
  // NEAR is 10 km from the station, FAR 30 km. The station needs 8,000 L of G, the most urgent, and 7,500 L of F.
  const stations: EveningStation[] = [
    {
      stationId: 'S',
      windowOpenMin: 300,
      windowCloseMin: 1200,
      tanks: [
        { fuelTypeId: 'F', levelL: 1500, capacityL: 9000, safetyStockL: 2000 },
        { fuelTypeId: 'G', levelL: 1000, capacityL: 9000, safetyStockL: 2000 },
      ],
    },
  ];
  const tanker = (tankerId: string, homeWarehouseId: string, compartmentL: number) => ({
    tankerId,
    homeWarehouseId,
    compartments: [
      { position: 1, sizeL: compartmentL },
      { position: 2, sizeL: compartmentL },
    ],
    consumptionLPerKm: 0.5,
  });
  const FAR = tanker('T9', 'FAR', 10_000);
  /** The trips of baseline A: warehouse, tanker, then the litres in the order of loading. */
  const tripsWith = (
    tankers: ReturnType<typeof tanker>[],
    nearStock = { F: 50_000, G: 50_000 },
  ) => {
    const stock = (litres: Record<string, number>) =>
      Object.entries(litres).map(([fuelTypeId, stockL]) => ({ fuelTypeId, stockL }));
    const { result } = baselinePlan('A', stations, {
      warehouses: [
        { warehouseId: 'FAR', stock: stock({ F: 50_000, G: 50_000 }) },
        { warehouseId: 'NEAR', stock: stock(nearStock) },
      ],
      tankers,
      drivers: tankers.map((t) => ({
        driverId: `D-${t.tankerId}`,
        homeWarehouseId: t.homeWarehouseId,
      })),
      matrix: {
        points: ['FAR', 'NEAR', 'S'],
        kmHundredths: [
          [0, 4000, 3000],
          [4000, 0, 1000],
          [3000, 1000, 0],
        ],
        minutes: [
          [0, 48, 36],
          [48, 0, 12],
          [36, 12, 0],
        ],
      },
      params: { unloadingBaseMin: 15, unloadingMinPer1000L: 3, fuelPriceUsdPerL: 2 },
    });
    return result.routes.map((r) => {
      const litres = r.stops[0]!.quantities.map((q) => `${q.fuelTypeId} ${q.litres}`);
      return `${r.warehouseId} ${r.tankerId}: ${litres.join(', ')}`;
    });
  };

  it('two fuels: the most urgent first, from the closest warehouse', () => {
    expect(tripsWith([FAR, tanker('T1', 'NEAR', 10_000)])).toEqual(['NEAR T1: G 8000, F 7500']);
    // One compartment holds 5,000 L, so G takes both and nothing is left for F.
    expect(tripsWith([FAR, tanker('T1', 'NEAR', 5000)])).toEqual(['NEAR T1: G 8000']);
  });

  it('two tankers of the closest warehouse: the one that carries the most', () => {
    const [small, large] = [tanker('T1', 'NEAR', 5000), tanker('T2', 'NEAR', 10_000)];
    expect(tripsWith([small, large])).toEqual(['NEAR T2: G 8000, F 7500']);
  });

  it('no tanker, or no stock of the most urgent fuel: the next warehouse', () => {
    expect(tripsWith([FAR])).toEqual(['FAR T9: G 8000, F 7500']);
    const near = tanker('T1', 'NEAR', 10_000);
    expect(tripsWith([FAR, near], { F: 50_000, G: 0 })).toEqual(['FAR T9: G 8000, F 7500']);
    // Only the other fuel is missing: the closest warehouse brings what it has.
    expect(tripsWith([FAR, near], { F: 0, G: 50_000 })).toEqual(['NEAR T1: G 8000']);
  });

  it('no tanker at all: no trip', () => {
    expect(tripsWith([])).toEqual([]);
  });
});

describe('the simulation on the sample data', () => {
  it('litres in = litres out + stock, and the same demand for the three', async () => {
    const runs: Simulation[] = [];
    for (const name of POLICIES) runs.push(await simulate(name, simTanks('low'), FEW_DAYS));
    for (const { tanks, totals } of runs)
      for (const tank of tanks) {
        const t = totals.get(tank.key)!;
        expect((tank.startL + t.deliveredL) * DAY_MIN).toBe(t.sold + t.level);
        const demand = tank.demandL.slice(0, FEW_DAYS.length).reduce((a, b) => a + b, 0);
        expect(t.sold + t.lost).toBe(demand * DAY_MIN);
      }
    expect(runs[1]!.tanks).toEqual(runs[0]!.tanks);
    expect(runs[2]!.tanks).toEqual(runs[0]!.tanks);
  }, 120_000);

  it('counts what explains the results', async () => {
    expect([median([5, 1, 9]), median([4, 1, 9, 2])]).toEqual([5, 3]);
    const one = await simulate('Baseline A', simTanks('low'), FEW_DAYS);
    const stops = one.plans.flatMap((p) => p.routes.flatMap((r) => r.stops));
    const m = measures(one);
    expect(m.stops).toBe(stops.length);
    expect(m.litresPerStop * m.stops).toBeCloseTo(m.deliveredL, 6);
    // From the low levels, more stations are due than the tankers of baseline A can serve in the first days.
    expect(m.notServed).toBeGreaterThan(0);
  }, 60_000);

  it('no sale after the reference date reaches a forecast', async () => {
    const tanks = simTanks('spread');
    const later = tanks.map((t) => ({
      ...t,
      demandL: t.demandL.map((d, i) => (i === 0 ? d : d * 2)),
    }));
    const [real, changed] = [
      await simulate('Venzini', tanks, FEW_DAYS),
      await simulate('Venzini', later, FEW_DAYS),
    ];
    // The plan of day 2 is made on the evening of day 1: the sales of day 2 are not known yet.
    expect(changed.plans.slice(0, 2)).toEqual(real.plans.slice(0, 2));
    expect(changed.plans[2]).not.toEqual(real.plans[2]);
  }, 120_000);

  it('the forecasts ignore later sales, even when they are given', async () => {
    const engine = boundEngine();
    const evening = (after: { date: string; litres: number }[]): Evening => ({
      ref: '2026-10-05',
      levels: new Map(),
      deliveries: new Map(),
      sales: new Map(
        simTanks('spread').map((t) => [
          t.key,
          [
            ...Array.from({ length: 28 }, (_, i) => ({
              date: `2026-09-${String(i + 3).padStart(2, '0')}`,
              litres: 500 + i,
            })),
            ...after,
          ],
        ]),
      ),
    });
    const later = await forecastsOf(engine, evening([{ date: '2026-10-06', litres: 9000 }]));
    expect(later).toEqual(await forecastsOf(engine, evening([])));
  }, 60_000);
});
