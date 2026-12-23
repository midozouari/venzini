import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { Alg03RiskScorer } from './engine/alg03-risk-scorer';
import type { RiskScorer } from './engine/risk-scorer';
import { RiskModule } from './risk.module';
import { RISK_SCORER } from './risk.tokens';

describe('RiskModule', () => {
  it('binds RISK_SCORER to the ALG-03 scorer and exports it', async () => {
    // RiskModule needs no database, so it is built for real.
    const moduleRef = await Test.createTestingModule({ imports: [RiskModule] }).compile();
    const scorer = moduleRef.get<RiskScorer>(RISK_SCORER);
    expect(scorer).toBeInstanceOf(Alg03RiskScorer);
    expect(scorer.score([])).toEqual({ tanks: [], ranking: [] });
    expect(Reflect.getMetadata('exports', RiskModule)).toContain(RISK_SCORER);
    await moduleRef.close();
  });
});
