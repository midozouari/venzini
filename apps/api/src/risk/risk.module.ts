import { Module } from '@nestjs/common';
import { Alg03RiskScorer } from './engine/alg03-risk-scorer';
import { RISK_SCORER } from './risk.tokens';

/**
 * MOD-RISK (SDD 5.9.3). Binds the Phase 5 ALG-03 scorer to RISK_SCORER, so other modules inject the token
 * and a scorer is swapped here alone. P5-T6 adds the risk endpoint and its sentences.
 */
@Module({
  providers: [{ provide: RISK_SCORER, useClass: Alg03RiskScorer }],
  exports: [RISK_SCORER],
})
export class RiskModule {}
