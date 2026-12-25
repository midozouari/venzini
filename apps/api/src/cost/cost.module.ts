import { Module } from '@nestjs/common';
import { COST_CALCULATOR } from './cost.tokens';
import { Alg05CostCalculator } from './engine/cost-calculator';

/**
 * MOD-COST (SDD 5.9.5, ALG-05). Binds the cost model to COST_CALCULATOR. No dependency: the price and the
 * consumption values are given by the caller (RoutingModule reads them with the plan's inputs).
 */
@Module({
  providers: [{ provide: COST_CALCULATOR, useClass: Alg05CostCalculator }],
  exports: [COST_CALCULATOR],
})
export class CostModule {}
