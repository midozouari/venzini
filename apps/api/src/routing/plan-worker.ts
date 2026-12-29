// Entry file of the routing worker thread (SDD 5.10.2, ADR-13). The only place where the engine meets a
// clock (NFR-19): at stopAt the search stops and the best plan so far is the answer. Kept to a few
// lines, because the coverage tool cannot see inside a worker (tests: plan-solver, plans-worker).
import { parentPort, workerData } from 'node:worker_threads';
import { createPlanner, type PlanJob, steadyNow } from './plan-engine';

const { problem, seed, maxEvals, stopAt } = workerData as PlanJob;
const shouldStop = () => steadyNow() >= stopAt;

parentPort!.postMessage(createPlanner().solve(problem, { seed, maxEvals, shouldStop }));
