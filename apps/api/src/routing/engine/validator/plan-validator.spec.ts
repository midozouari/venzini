import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Alg05CostCalculator } from '../../../cost/engine/cost-calculator';
import { kitProblem } from '../../../testing/routing-kit';
import { InsertionLocalSearchPlanner } from '../insertion-local-search-planner';
import { HardRulePlanValidator } from './plan-validator';
import type { ViolationRule } from './violation';
import type { PlannedRoute, RoutingProblem, RoutingResult } from '../routing-types';

// A plan with two warehouses, a second trip, two fuels and a fallback: W1 runs out of Diesel after S1, so
// S3 gets its Diesel from W2 (TPL-FB-01); S4 does not fit T1's compartments with S1 and S2 and takes T1's
// second trip.
const problem = kitProblem({
  warehouses: [
    { id: 'W1', x: 0, y: 0, stock: { P95: 30_000, DIESEL: 5000 } },
    { id: 'W2', x: 20, y: 0, stock: { P95: 30_000, DIESEL: 30_000 } },
  ],
  stations: [
    { id: 'S1', x: 3, y: 0, fuels: [{ fuel: 'DIESEL', litres: 5000, hours: 5 }] },
    { id: 'S2', x: 4, y: 1, fuels: [{ fuel: 'P95', litres: 6000, hours: 30 }] },
    { id: 'S3', x: 5, y: 0, fuels: [{ fuel: 'DIESEL', litres: 4000, hours: 8 }] },
    { id: 'S4', x: 2, y: -1, fuels: [{ fuel: 'P95', litres: 9000, hours: 60 }] },
  ],
  tankers: [
    { id: 'T1', home: 'W1', sizes: [10_000, 10_000] },
    { id: 'T2', home: 'W2', sizes: [10_000, 10_000, 10_000] },
  ],
  drivers: { D1: 'W1', D2: 'W2' },
});
const outcome = new InsertionLocalSearchPlanner(new Alg05CostCalculator()).solve(problem);
if (outcome.kind !== 'plan') throw new Error('the baseline must be a plan');
const plan = outcome.result;
const validator = new HardRulePlanValidator();

type Mutation = (p: RoutingProblem, r: RoutingResult) => void;
const routes = (r: RoutingResult) => r.routes as PlannedRoute[];
const route = (r: RoutingResult, tanker: string, trip: number) =>
  routes(r).find((x) => x.tankerId === tanker && x.tripNo === trip)!;
const stopOf = (r: RoutingResult, station: string) =>
  routes(r)
    .flatMap((x) => x.stops)
    .find((s) => s.stationId === station)! as {
    -readonly [K in keyof PlannedRoute['stops'][number]]: PlannedRoute['stops'][number][K];
  };
const fuelOf = (p: RoutingProblem, station: string) =>
  p.stations.find((s) => s.stationId === station)!.fuels[0]! as {
    -readonly [K in keyof RoutingProblem['stations'][number]['fuels'][number]]: unknown;
  };

function broken(mutate: Mutation): ViolationRule[] {
  const p = structuredClone(problem) as RoutingProblem;
  const r = structuredClone(plan) as RoutingResult;
  mutate(p, r);
  return [...new Set(validator.check(p, r).map((v) => v.rule))];
}

describe('PlanValidator baseline', () => {
  it('the planner plan is what the cases below break: 2 warehouses, a second trip and a fallback', () => {
    expect(
      plan.routes.map(
        (x) => `${x.tankerId}/${x.tripNo}: ${x.stops.map((s) => s.stationId).join(' ')}`,
      ),
    ).toEqual(['T1/1: S2 S1', 'T1/2: S4', 'T2/1: S3']);
    expect(plan.fallbacks).toEqual([
      { stationId: 'S3', fuelTypeId: 'DIESEL', warehouseId: 'W2', nearestWarehouseId: 'W1' },
    ]);
    expect(validator.check(problem, plan)).toEqual([]);
  });
});

describe('PlanValidator: one broken plan per rule (ERR-SYS-02 when any is found)', () => {
  const cases: [string, ViolationRule, Mutation][] = [
    [
      'BR-04 a delivery above the free storage',
      'BR-04',
      (p) => (fuelOf(p, 'S2').capacityL = 1000 + 5900),
    ],
    [
      'BR-05 a full delivery that falls below safety stock',
      'BR-05',
      (p) => (fuelOf(p, 'S2').forecastL = [4000, 4000, 0, 0, 0, 0, 0]),
    ],
    [
      'BR-05 a reduced delivery without a reason',
      'BR-05',
      (p) => (fuelOf(p, 'S2').requestedL = 6100),
    ],
    [
      'BR-06 a load above the tanker capacity',
      'BR-06',
      (p) => p.tankers[0]!.compartments.forEach((c) => ((c as { sizeL: number }).sizeL = 5000)),
    ],
    [
      'BR-07 an arrival after the window closes',
      'BR-07',
      (p, r) => (p.stations[1]!.windowCloseMin = stopOf(r, 'S2').arrivalMin - 1),
    ],
    [
      'BR-08 loads above the warehouse stock',
      'BR-08',
      (p) => ((p.warehouses[0]!.stock[0] as { stockL: number }).stockL = 1000),
    ],
    [
      'BR-17 a closer warehouse still has the deciding fuel',
      'BR-17',
      (p) => ((p.warehouses[0]!.stock[1] as { stockL: number }).stockL = 9000),
    ],
    [
      'BR-17 a more urgent fuel still in stock but not delivered',
      'BR-17',
      (p) => {
        const s = p.stations[1]! as unknown as { fuels: unknown[] };
        s.fuels = [
          ...s.fuels,
          {
            ...p.stations[1]!.fuels[0]!,
            fuelTypeId: 'DIESEL',
            requestedL: 100,
            hoursToStockout: 1,
          },
        ];
      },
    ],
    [
      'BR-18 a route from another warehouse than its tanker',
      'BR-18',
      (_, r) => (route(r, 'T1', 1).warehouseId = 'W2'),
    ],
    [
      'BR-23 two first trips',
      'BR-23',
      (_, r) => ((route(r, 'T1', 2) as { tripNo: number }).tripNo = 1),
    ],
    ['BR-23 a departure before 05:00', 'BR-23', (_, r) => (route(r, 'T1', 1).departureMin = 299)],
    [
      'BR-23 a second trip before the reload ends',
      'BR-23',
      (_, r) => (route(r, 'T1', 2).departureMin = route(r, 'T1', 1).returnMin + 29),
    ],
    [
      'BR-23 a second trip back after 22:00',
      'BR-23',
      (_, r) => (route(r, 'T1', 2).returnMin = 1321),
    ],
    [
      'BR-24 a station on two stops',
      'BR-24',
      (_, r) => (route(r, 'T2', 1).stops as unknown[]).push(stopOf(r, 'S2')),
    ],
    [
      'BR-25 a route that does not return home',
      'BR-25',
      (_, r) => ((route(r, 'T2', 1).segments.at(-1) as { to: string }).to = 'W1'),
    ],
    [
      'BR-25 km that are not the sum of the legs',
      'BR-25',
      (_, r) => (route(r, 'T2', 1).kmHundredths += 1),
    ],
    [
      'BR-25 a route through a point without distances',
      'BR-25',
      (p) => ((p.matrix.points as string[])[p.matrix.points.indexOf('S4')] = 'S9'),
    ],
    [
      'BR-31 a compartment above its size',
      'BR-31',
      (_, r) => {
        const c = route(r, 'T1', 1).compartments as unknown as {
          litres: number;
          fuelTypeId: string | null;
        }[];
        const used = c.filter((x) => x.fuelTypeId !== null);
        used[0]!.litres += 4000;
        used[1]!.litres -= 4000;
      },
    ],
    [
      'BR-31 compartments that do not match the tanker',
      'BR-31',
      (_, r) => (route(r, 'T1', 1).compartments as unknown[]).pop(),
    ],
    [
      'BR-31 litres in a compartment without a fuel',
      'BR-31',
      (_, r) => {
        const c = route(r, 'T2', 1).compartments as unknown as {
          litres: number;
          fuelTypeId: string | null;
        }[];
        c.find((x) => x.fuelTypeId === null)!.litres = 100;
      },
    ],
    [
      "FR-35 a driver who is not the tanker's pair",
      'FR-35',
      (_, r) => (route(r, 'T1', 1).driverId = 'D2'),
    ],
    ['FR-35 a tanker that is not available', 'FR-35', (p) => (p.tankers as unknown[]).splice(1, 1)],
    [
      'FR-35 a wrong list of tankers without a driver',
      'FR-35',
      (_, r) => (r.unpairedTankers as string[]).push('T9'),
    ],
    [
      'FR-78 an arrival that does not follow Eq. 20',
      'FR-78',
      (_, r) => (stopOf(r, 'S2').arrivalMin += 1),
    ],
    [
      'FR-78 an unloading time that does not follow Eq. 21',
      'FR-78',
      (_, r) => (stopOf(r, 'S3').unloadMin += 1),
    ],
    [
      'FR-78 a return that is not departure + driving + unloading + waiting',
      'FR-78',
      (_, r) => (route(r, 'T2', 1).minutes += 1),
    ],
    ['AC-16 plan totals that are not the sums', 'AC-16', (_, r) => (r.totals.litres += 100)],
    [
      'AC-16 a route cost that is not km × consumption × price',
      'AC-16',
      (_, r) => {
        const c = route(r, 'T2', 1).cost!;
        route(r, 'T2', 1).cost = { ...c, milli: c.milli + 1 };
      },
    ],
    [
      'AC-16 a plan cost that is not the sum of the route costs',
      'AC-16',
      (_, r) => (r.cost = { ...r.cost!, cents: r.cost!.cents + 1 }),
    ],
    [
      'AC-16 an ERR-DATA-03 flag without a missing value',
      'AC-16',
      (_, r) => (r.costFlag = 'ERR-DATA-03'),
    ],
    [
      'AC-16 no ERR-DATA-03 flag although the price is missing',
      'AC-16',
      (p) => (p.params.fuelPriceUsdPerL = null),
    ],
    [
      'QTY a quantity that is not whole 100 L',
      'QTY',
      (_, r) => ((stopOf(r, 'S2').quantities[0] as { litres: number }).litres = 5950),
    ],
    [
      'QTY a fuel that was not requested',
      'QTY',
      (_, r) => ((stopOf(r, 'S2').quantities[0] as { fuelTypeId: string }).fuelTypeId = 'LPG'),
    ],
    [
      'COMPLETE a requested fuel neither delivered nor listed',
      'COMPLETE',
      (_, r) => (route(r, 'T1', 2).stops = []),
    ],
    [
      'COMPLETE a delivered fuel also listed as unserved',
      'COMPLETE',
      (_, r) =>
        (r.unserved as unknown[]).push({
          stationId: 'S2',
          fuelTypeId: 'P95',
          reason: { code: 'no_distance' },
        }),
    ],
    [
      'COMPLETE a fuel listed as unserved that was not requested',
      'COMPLETE',
      (_, r) =>
        (r.unserved as unknown[]).push({
          stationId: 'S2',
          fuelTypeId: 'DIESEL',
          reason: { code: 'no_distance' },
        }),
    ],
    [
      'FR-38 a no_stock reason with no warehouse named, while one still has the fuel',
      'FR-38',
      // W1 has no Diesel left, W2 still has 26,000 L.
      (_, r) =>
        (r.unserved as unknown[]).push({
          stationId: 'S1',
          fuelTypeId: 'DIESEL',
          reason: { code: 'no_stock', warehouseId: null },
        }),
    ],
    [
      'FR-38 a no_stock reason naming a warehouse that still has the fuel',
      'FR-38',
      (_, r) =>
        (r.unserved as unknown[]).push({
          stationId: 'S1',
          fuelTypeId: 'DIESEL',
          reason: { code: 'no_stock', warehouseId: 'W2' },
        }),
    ],
    [
      'TPL-FB-01 a fallback while the nearest warehouse still has the fuel',
      'TPL-FB-01',
      (_, r) =>
        (r.fallbacks as unknown[]).push({
          stationId: 'S2',
          fuelTypeId: 'P95',
          warehouseId: 'W1',
          nearestWarehouseId: 'W1',
        }),
    ],
  ];

  it.each(cases)('%s', (_, rule, mutate) => {
    expect(broken(mutate)).toContain(rule);
  });

  it.each(cases)('on an edited plan too, unless a risk shows it: %s', (name, rule, mutate) => {
    const p = structuredClone(problem) as RoutingProblem;
    const r = structuredClone(plan) as RoutingResult;
    mutate(p, r);
    const found = validator.checkEdited(p, plan, r, []).map((v) => v.rule);
    // The load of a trip and a late arrival are what an edit may break: then the missing risk is reported.
    const byEdit = rule === 'BR-06' || rule === 'BR-07';
    expect(found, name).toContain(byEdit ? 'FR-62' : rule);
  });

  it('FR-38 accepts a true no_stock reason: W1 has no Diesel left (99 L pass, 100 L do not)', () => {
    const named = (left: number) =>
      broken((p, r) => {
        (p.warehouses[0]!.stock[1] as { stockL: number }).stockL = 5000 + left;
        (r.unserved as unknown[]).push({
          stationId: 'S1',
          fuelTypeId: 'DIESEL',
          reason: { code: 'no_stock', warehouseId: 'W1' },
        });
      });
    expect(named(99)).not.toContain('FR-38');
    expect(named(100)).toContain('FR-38');
  });

  it('has a case for every rule it checks', () => {
    const rules: ViolationRule[] = [
      'BR-04',
      'BR-05',
      'BR-06',
      'BR-07',
      'BR-08',
      'BR-17',
      'BR-18',
      'BR-23',
      'BR-24',
      'BR-25',
      'BR-31',
      'FR-35',
      'FR-38',
      'FR-78',
      'AC-16',
      'QTY',
      'COMPLETE',
      'TPL-FB-01',
    ];
    const inOrder = (xs: ViolationRule[]) => xs.toSorted((a, b) => a.localeCompare(b));
    expect(inOrder([...new Set(cases.map(([, rule]) => rule))])).toEqual(inOrder(rules));
  });
});

describe('PlanValidator independence', () => {
  it('imports only the shared types and its own files, never the planner code it checks', () => {
    const files = readdirSync(__dirname).filter((f) => !f.endsWith('.spec.ts'));
    expect(files.length).toBeGreaterThan(5);
    const own = files.map((f) => `./${f.replace('.ts', '')}`);
    for (const file of files) {
      const source = readFileSync(join(__dirname, file), 'utf8');
      const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
      expect(['../routing-types', ...own], file).toEqual(expect.arrayContaining(imports));
    }
  });
});
