import { Alg05CostCalculator } from '../cost/engine/cost-calculator';
import { InsertionLocalSearchPlanner } from './engine/insertion-local-search-planner';
import type { RoutePlanner } from './engine/route-planner';
import type { RoutingProblem } from './engine/routing-types';

/**
 * The planner and the cost model behind every plan, chosen here and nowhere else: plans are made in a worker
 * thread, which has no Nest modules to take them from. With every feasibility rule and every move.
 */
export const createPlanner = (): RoutePlanner =>
  new InsertionLocalSearchPlanner(new Alg05CostCalculator());

/** What the worker thread receives: plain data only, copied by Node.js. */
export interface PlanJob {
  problem: RoutingProblem;
  /** ROUTING_SEED, ROUTING_MAX_EVALS and ROUTING_TIME_LIMIT_MS (SDD 5.11.2). */
  seed: number;
  maxEvals: number;
  timeLimitMs: number;
}
