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
  /** ROUTING_SEED and ROUTING_MAX_EVALS (SDD 5.11.2). */
  seed: number;
  maxEvals: number;
  /**
   * When the search stops (ROUTING_TIME_LIMIT_MS), in ms of the epoch: a moment, not a duration, so that the time a
   * slow computer needs to start the thread counts too.
   */
  stopAt: number;
}

/** The time now for `stopAt`: the same in every thread, and never moved by a change of the computer's clock. */
export const steadyNow = (): number => performance.timeOrigin + performance.now();
