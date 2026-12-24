import { describe, expect, it } from 'vitest';
import { Alg03RiskScorer } from './engine/alg03-risk-scorer';
import { RiskModule } from './risk.module';
import { RISK_SCORER } from './risk.tokens';

describe('RiskModule', () => {
  it('binds RISK_SCORER to the ALG-03 scorer and exports it', () => {
    // Read from the module's metadata: since P5-T6 building the module needs the database (DataModule).
    const providers = Reflect.getMetadata('providers', RiskModule) as unknown[];
    expect(providers).toContainEqual({ provide: RISK_SCORER, useClass: Alg03RiskScorer });
    expect(new Alg03RiskScorer().score([])).toEqual({ tanks: [], ranking: [] });
    expect(Reflect.getMetadata('exports', RiskModule)).toContain(RISK_SCORER);
  });
});
