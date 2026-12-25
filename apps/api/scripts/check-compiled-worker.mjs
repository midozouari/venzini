// CI check after the build (QA-P6-01): the compiled PlanWorkerStarter and PlanSolver of dist, exactly as the API
// runs them, solve one small problem in a real worker thread. The tests run the worker from its TypeScript
// source, so only this check sees a worker file that the build moved or that cannot load.
// Usage (from apps/api, after pnpm build): node scripts/check-compiled-worker.mjs
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const load = createRequire(import.meta.url);
const { PlanSolver } = load('../dist/routing/plan-solver.js');
const { PlanWorkerStarter } = load('../dist/routing/plan-worker-starter.js');

// One station 10 km from its warehouse asks for 5,000 L.
const problem = {
  stations: [
    {
      stationId: 'S1',
      rank: 1,
      riskLevel: 'medium',
      hoursToStockout: 48,
      stockoutMin: 48 * 60,
      windowOpenMin: 6 * 60,
      windowCloseMin: 18 * 60,
      fuels: [
        {
          fuelTypeId: 'P95',
          requestedL: 5000,
          hoursToStockout: 48,
          riskLevel: 'medium',
          levelL: 1000,
          capacityL: 10_000,
          safetyStockL: 500,
          forecastL: [0, 0, 0, 0, 0, 0, 0],
        },
      ],
    },
  ],
  warehouses: [{ warehouseId: 'W1', stock: [{ fuelTypeId: 'P95', stockL: 50_000 }] }],
  tankers: [
    {
      tankerId: 'T1',
      homeWarehouseId: 'W1',
      compartments: [{ position: 1, sizeL: 10_000 }],
      consumptionLPerKm: 0.35,
    },
  ],
  drivers: [{ driverId: 'D1', homeWarehouseId: 'W1' }],
  matrix: {
    points: ['W1', 'S1'],
    kmHundredths: [
      [0, 1000],
      [1000, 0],
    ],
    minutes: [
      [0, 12],
      [12, 0],
    ],
  },
  params: { unloadingBaseMin: 15, unloadingMinPer1000L: 3, fuelPriceUsdPerL: 0.9 },
};

const solver = new PlanSolver(new PlanWorkerStarter(), {
  routing: { seed: 42, maxEvals: 200_000, timeLimitMs: 8000 },
});
const outcome = await solver.solve(problem);
assert.equal(outcome.kind, 'plan');
assert.deepEqual(
  outcome.result.routes.map((r) => [r.tankerId, r.driverId, r.stops.map((s) => s.stationId)]),
  [['T1', 'D1', ['S1']]],
);
// 20 km × 0.35 L/km × $0.90.
assert.equal(outcome.result.cost.storedUsd, 6.3);
console.log('Compiled routing worker: one plan made.');
