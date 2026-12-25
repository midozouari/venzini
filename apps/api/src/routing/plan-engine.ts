import type { CostCalculator } from '../cost/engine/cost-calculator';
import { InsertionLocalSearchPlanner } from './engine/insertion-local-search-planner';
import type { RoutingProblem } from './engine/routing-types';

/**
 * Builds the planner with every feasibility rule: the binding never passes a list of rules to remove. In a
 * file without Nest, because the worker thread builds its own planner with it.
 */
export const plannerFactory = (cost: CostCalculator) => new InsertionLocalSearchPlanner(cost);

/** What the worker thread receives: plain data only, copied by Node.js. */
export interface PlanJob {
  problem: RoutingProblem;
  /** ROUTING_SEED, ROUTING_MAX_EVALS and ROUTING_TIME_LIMIT_MS (SDD 5.11.2). */
  seed: number;
  maxEvals: number;
  timeLimitMs: number;
}
