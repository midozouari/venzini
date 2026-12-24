import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { CostModule } from './cost.module';
import { COST_CALCULATOR } from './cost.tokens';
import { Alg05CostCalculator, type CostCalculator } from './engine/cost-calculator';

describe('CostModule', () => {
  it('binds COST_CALCULATOR to the ALG-05 calculator and exports it', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [CostModule] }).compile();
    const calc = moduleRef.get<CostCalculator>(COST_CALCULATOR);
    expect(calc).toBeInstanceOf(Alg05CostCalculator);
    expect(Reflect.getMetadata('exports', CostModule)).toContain(COST_CALCULATOR);
  });
});
