import { Inject, Injectable } from '@nestjs/common';
import type { RoutePlanner } from './engine/route-planner';
import type { PlanOutcome, RoutingProblem } from './engine/routing-types';
import { ROUTE_PLANNER } from './routing.tokens';

/**
 * Runs the routing engine for the plan service. On the main thread for now, stopped by its evaluation
 * budget; Build 4 (P6-T6) moves the call into a worker thread behind the same async method.
 */
@Injectable()
export class PlanSolver {
  constructor(@Inject(ROUTE_PLANNER) private readonly planner: RoutePlanner) {}

  async solve(problem: RoutingProblem): Promise<PlanOutcome> {
    return this.planner.solve(problem);
  }
}
