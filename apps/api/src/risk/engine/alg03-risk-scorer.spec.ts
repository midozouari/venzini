// ALG-03 (SDD 5.9.3, FR-24, FR-25, BR-26, AI-16): the SDD example, the limits (boundary values), a decision
// table for the ranking (one case per key of Eq. 16) and independence from the input order.
import { describe, expect, it } from 'vitest';
import { Alg03RiskScorer, needsFuel, refillLitres, scoreTank } from './alg03-risk-scorer';
import type { StationRiskInput, TankRiskInput } from './risk-scorer';

const scorer = new Alg03RiskScorer();
const week = (perDay: number) => Array.from({ length: 7 }, () => perDay);
const round1 = (x: number) => Math.round(x * 10) / 10;

/** A tank selling 1,000 L a day: hours to stockout = 24 × level ÷ 1,000 within the week. */
const tank = (over: Partial<TankRiskInput> = {}): TankRiskInput => ({
  fuelTypeId: 'P95',
  levelL: 2000,
  capacityL: 30000,
  safetyStockL: 1000,
  forecastL: week(1000),
  ...over,
});

const station = (
  stationId: string,
  over: Partial<StationRiskInput> = {},
  tankOver: Partial<TankRiskInput> = {},
): StationRiskInput => ({
  stationId,
  distanceKm: 20,
  carriedOver: false,
  tanks: [tank(tankOver)],
  ...over,
});

const ranked = (stations: StationRiskInput[]) =>
  scorer.score(stations).ranking.map((r) => r.stationId);

describe('ALG-03 per tank', () => {
  it('SDD 5.9.3 example (ST014 Petrol 95): 57 h, medium, refill 10,500 L', () => {
    const forecastL = [4047, 3915, 4021, 4300, 4290, 4291, 4290];
    expect(forecastL.reduce((a, b) => a + b, 0)).toBe(29154);
    const r = scoreTank('ST014', {
      fuelTypeId: 'P95',
      levelL: 9500,
      capacityL: 20000,
      safetyStockL: 4000,
      forecastL,
    });
    expect(r.hoursToStockout).toBeCloseTo(48 + (24 * 1538) / 4021, 10);
    expect(Math.round(r.hoursToStockout!)).toBe(57);
    expect(r).toMatchObject({ riskLevel: 'medium', needsFuel: true, refillL: 10500 });
  });

  // BR-26 on the exact hours: 23.99 h and 72.01 h round to 24.0 and 72.0 but stay high and low.
  it.each([
    { levelL: 999, hours: 23.976, rounded: 24, risk: 'high' },
    { levelL: 1000, hours: 24, rounded: 24, risk: 'medium' },
    { levelL: 3000, hours: 72, rounded: 72, risk: 'medium' },
    { levelL: 3001, hours: 72.024, rounded: 72, risk: 'low' },
  ])('level $levelL L at 1,000 L a day: $hours h → $risk', ({ levelL, hours, rounded, risk }) => {
    const r = scoreTank('ST001', tank({ levelL, forecastL: week(1000) }));
    expect(r.hoursToStockout).toBeCloseTo(hours, 10);
    expect(round1(r.hoursToStockout!)).toBe(rounded);
    expect(r.riskLevel).toBe(risk);
  });

  it('FR-25: a level ending exactly at the safety stock does not need fuel; 1 L less does', () => {
    // 7,000 L sold in the week, safety stock 1,000 L.
    expect(needsFuel(8000, 1000, week(1000))).toBe(false);
    expect(needsFuel(7999, 1000, week(1000))).toBe(true);
    expect(scoreTank('ST001', tank({ levelL: 8000 }))).toMatchObject({
      hoursToStockout: null,
      riskLevel: 'low',
      needsFuel: false,
      refillL: 0,
    });
    // 1 L short: it needs fuel, but Eq. 17 rounds the 1 L refill down to 0, so it is not ranked (P5-T1).
    expect(scoreTank('ST001', tank({ levelL: 7999 }))).toMatchObject({
      needsFuel: true,
      refillL: 0,
    });
    expect(ranked([station('ST001', {}, { levelL: 7999 })])).toEqual([]);
  });

  it('FR-25: the need is checked on every day, not only at the end of the week', () => {
    expect(needsFuel(3000, 2500, [1000, 0, 0, 0, 0, 0, 0])).toBe(true);
    expect(needsFuel(3000, 2000, [1000, 0, 0, 0, 0, 0, 0])).toBe(false);
  });

  it.each([
    { free: 99, refill: 0 },
    { free: 100, refill: 100 },
    { free: 199, refill: 100 },
  ])('Eq. 17: $free L of free space gives a $refill L refill', ({ free, refill }) => {
    const r = scoreTank('ST001', tank({ capacityL: 2000 + free, levelL: 2000 }));
    expect(r.needsFuel).toBe(true);
    expect(r.refillL).toBe(refill);
  });

  it('Eq. 17: the week plus the safety stock, rounded down to 100 L, never negative', () => {
    // 1,000 + 7,000 − 2,050 = 5,950 → 5,900 L (free space 27,950 L).
    expect(refillLitres(2050, 30000, 1000, week(1000))).toBe(5900);
    // More than enough stock: the raw value is negative, the refill is 0.
    expect(refillLitres(20000, 30000, 1000, week(1000))).toBe(0);
  });

  it('full tank: needs fuel but no space, so refill 0', () => {
    const r = scoreTank('ST001', tank({ levelL: 5000, capacityL: 5000 }));
    expect(r).toMatchObject({ riskLevel: 'low', needsFuel: true, refillL: 0 });
    expect(r.hoursToStockout).toBe(120);
  });

  it('empty tank: 0 hours, high, refill of the week plus the safety stock (capped by the capacity)', () => {
    expect(scoreTank('ST001', tank({ levelL: 0 }))).toEqual({
      stationId: 'ST001',
      fuelTypeId: 'P95',
      hoursToStockout: 0,
      riskLevel: 'high',
      needsFuel: true,
      refillL: 8000,
    });
    expect(scoreTank('ST001', tank({ levelL: 0, capacityL: 5050 })).refillL).toBe(5000);
  });

  it('zero demand: never runs dry (low); needs fuel only when already below the safety stock', () => {
    expect(scoreTank('ST001', tank({ levelL: 3000, forecastL: week(0) }))).toMatchObject({
      hoursToStockout: null,
      riskLevel: 'low',
      needsFuel: false,
      refillL: 0,
    });
    expect(
      scoreTank('ST001', tank({ levelL: 450, safetyStockL: 1000, forecastL: week(0) })),
    ).toMatchObject({ hoursToStockout: null, riskLevel: 'low', needsFuel: true, refillL: 500 });
  });
});

describe('ALG-03 per station', () => {
  it('two fuels: highest risk, shortest hours, total refill; each tank keeps its own risk', () => {
    const result = scorer.score([
      station('ST003', {
        tanks: [
          tank({ fuelTypeId: 'P95', levelL: 500 }), // 12 h, high, refill 7,500
          tank({ fuelTypeId: 'DIESEL', levelL: 7500 }), // lasts the week, low, refill 500
        ],
      }),
    ]);
    expect(result.tanks.map((t) => [t.fuelTypeId, t.riskLevel, t.refillL])).toEqual([
      ['DIESEL', 'low', 500],
      ['P95', 'high', 7500],
    ]);
    expect(result.ranking).toEqual([
      { stationId: 'ST003', riskLevel: 'high', hoursToStockout: 12, refillL: 8000, rank: 1 },
    ]);
  });

  it('hours are null only when no tank runs dry', () => {
    const result = scorer.score([
      station('ST004', {
        tanks: [
          tank({ fuelTypeId: 'P95', levelL: 7500 }),
          tank({ fuelTypeId: 'DIESEL', levelL: 7600 }),
        ],
      }),
    ]);
    expect(result.ranking[0]).toMatchObject({ riskLevel: 'low', hoursToStockout: null });
  });

  it('a station with one fuel', () => {
    expect(scorer.score([station('ST010', {}, { levelL: 1000 })]).ranking).toEqual([
      { stationId: 'ST010', riskLevel: 'medium', hoursToStockout: 24, refillL: 7000, rank: 1 },
    ]);
  });

  it('a station whose tanks do not need fuel is not ranked, but its tanks are still scored', () => {
    const result = scorer.score([station('ST011', {}, { levelL: 9000 })]);
    expect(result.ranking).toEqual([]);
    expect(result.tanks).toHaveLength(1);
  });

  it('missing distance (ERR-DATA-02, SC-06): tanks scored, ranked last on the distance key', () => {
    const result = scorer.score([
      station('ST001', { distanceKm: null }),
      station('ST002', { distanceKm: 80 }),
    ]);
    expect(result.tanks.map((t) => t.stationId)).toEqual(['ST001', 'ST002']);
    expect(result.ranking.map((r) => r.stationId)).toEqual(['ST002', 'ST001']);
  });

  it('a station given twice is refused', () => {
    expect(() => scorer.score([station('ST001'), station('ST001')])).toThrow(
      'Station ST001 given twice',
    );
  });
});

describe('ALG-03 ranking (Eq. 16): decision table', () => {
  // In each case only the named key decides: A wins on it, B wins on every later key, ID included
  // (B = ST001 sorts before A = ST002), and every earlier key is equal.
  const cases: {
    key: string;
    a: Partial<StationRiskInput>;
    b: Partial<StationRiskInput>;
    at: Partial<TankRiskInput>;
    bt: Partial<TankRiskInput>;
  }[] = [
    {
      key: '1 risk level (high before medium)',
      a: { distanceKm: 90 },
      b: { distanceKm: 5, carriedOver: true },
      at: { levelL: 500, safetyStockL: 0 }, // 12 h high, refill 6,500
      bt: { levelL: 2000, safetyStockL: 9000 }, // 48 h medium, refill 14,000
    },
    {
      key: '2 carried over first',
      a: { carriedOver: true, distanceKm: 90 },
      b: { distanceKm: 5 },
      at: { levelL: 2000, safetyStockL: 0 }, // 48 h, refill 5,000
      bt: { levelL: 2000, safetyStockL: 9000 }, // 48 h, refill 14,000
    },
    {
      key: '3 hours to stockout (shortest first)',
      a: { distanceKm: 90 },
      b: { distanceKm: 5 },
      at: { levelL: 1250, safetyStockL: 0 }, // 30 h, refill 5,700
      bt: { levelL: 1700, safetyStockL: 9000 }, // 40.8 h, refill 14,300
    },
    {
      key: '4 refill (largest first)',
      a: { distanceKm: 90 },
      b: { distanceKm: 5 },
      at: { levelL: 2000, safetyStockL: 3000 }, // refill 8,000
      bt: { levelL: 2000, safetyStockL: 1000 }, // refill 6,000
    },
    {
      key: '5 distance (shortest first)',
      a: { distanceKm: 5 },
      b: { distanceKm: 90 },
      at: {},
      bt: {},
    },
    { key: '6 station ID', a: {}, b: {}, at: {}, bt: {} },
  ];

  it.each(cases)('$key', ({ key, a, b, at, bt }) => {
    // Case 6: with every key equal, the lower ID (ST001) wins.
    const expected = key.startsWith('6') ? ['ST001', 'ST002'] : ['ST002', 'ST001'];
    expect(ranked([station('ST001', b, bt), station('ST002', a, at)])).toEqual(expected);
  });

  it('3 hours: a station that lasts the week (null) comes after one that runs dry on day 7', () => {
    // Both low: 7,000 L = 168 h; 7,500 L lasts the week. Refill 1,000 L each.
    expect(
      ranked([
        station('ST001', {}, { levelL: 7500, safetyStockL: 1500 }),
        station('ST002', {}, { levelL: 7000, safetyStockL: 1000 }),
      ]),
    ).toEqual(['ST002', 'ST001']);
  });

  it('AI-16: a remote, low-volume, high-risk station stays ahead of every medium-risk one', () => {
    const remote = station(
      'ST018',
      { distanceKm: 140 },
      { levelL: 100, capacityL: 3000, safetyStockL: 200, forecastL: week(300) }, // 8 h, refill 2,200
    );
    const medium = ['ST001', 'ST002', 'ST003'].map((id, i) =>
      station(
        id,
        { distanceKm: 2 + i, carriedOver: true },
        { levelL: [2500, 2800, 3000][i]!, safetyStockL: 12000 }, // 60, 67.2, 72 h; refills ≥ 16,000
      ),
    );
    const result = scorer.score([...medium, remote]);
    expect(result.ranking.map((r) => [r.stationId, r.riskLevel])).toEqual([
      ['ST018', 'high'],
      ['ST001', 'medium'],
      ['ST002', 'medium'],
      ['ST003', 'medium'],
    ]);
    expect(result.ranking[0]!.refillL).toBeLessThan(result.ranking[3]!.refillL);
  });
});

describe('ALG-03 input order', () => {
  const stations: StationRiskInput[] = [
    station('ST005', { distanceKm: 40 }, { levelL: 1500 }),
    station('ST001', {
      distanceKm: 12,
      tanks: [
        tank({ fuelTypeId: 'P95', levelL: 600 }),
        tank({ fuelTypeId: 'DIESEL', levelL: 4000 }),
      ],
    }),
    station('ST009', { distanceKm: null }, { levelL: 1500 }),
    station('ST002', { distanceKm: 12 }, { levelL: 9000 }),
    station('ST007', { distanceKm: 40, carriedOver: true }, { levelL: 1500 }),
    station('ST003', { distanceKm: 8 }, { levelL: 7999 }),
  ];

  it('shuffled stations and tanks give the same result', () => {
    const expected = scorer.score(stations);
    expect(expected.ranking.map((r) => r.stationId)).toEqual(['ST001', 'ST007', 'ST005', 'ST009']);
    const shuffles = [
      [...stations].reverse(),
      [...stations.slice(3), ...stations.slice(0, 3)],
      stations.map((s) => ({ ...s, tanks: [...s.tanks].reverse() })).reverse(),
    ];
    for (const shuffled of shuffles) expect(scorer.score(shuffled)).toEqual(expected);
  });
});
