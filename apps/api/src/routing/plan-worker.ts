// Entry file of the routing worker thread (SDD 5.10.2, ADR-13). The only place where the engine meets a
// clock (NFR-19): after timeLimitMs the search stops and the best plan so far is the answer. Kept to a few
// lines, because the coverage tool cannot see inside a worker (tests: plan-solver, plans-worker).
import { parentPort, workerData } from 'node:worker_threads';
import { Alg05CostCalculator } from '../cost/engine/cost-calculator';
import { type PlanJob, plannerFactory } from './plan-engine';

const { problem, seed, maxEvals, timeLimitMs } = workerData as PlanJob;
const stopAt = performance.now() + timeLimitMs;
const shouldStop = () => performance.now() >= stopAt;

parentPort!.postMessage(
  plannerFactory(new Alg05CostCalculator()).solve(problem, { seed, maxEvals, shouldStop }),
);
