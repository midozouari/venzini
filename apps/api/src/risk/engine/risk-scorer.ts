// RiskScorer (MOD-RISK, ALG-03, SDD 5.9.3): time to stockout, risk level, refill quantity and
// the delivery priority of the stations that need fuel. Bound with the token RISK_SCORER (risk.tokens.ts)
// to Alg03RiskScorer (alg03-risk-scorer.ts) in RiskModule. Synchronous: ALG-03 is a set of fixed rules,
// not a trained model.
//
// Pure (SDD Appendix B, ADR-02): no NestJS, Prisma, clock, environment or random source
// (engine-purity.spec.ts). The warehouse stock allocation of ALG-03 (Eq. 18–19) is part of the routing engine
// (routing/engine/allocation.ts).
//
// Time to stockout (Eq. 13–14) is the shared pure function stockout() in packages/contracts/src/stockout.ts,
// so ForecastModule (TPL-FC-07 run-out date) and this scorer use the same rule without depending on each
// other.
import type { RiskLevel } from '@venzini/contracts';

/** One tank of a station, with its level and forecast. */
export interface TankRiskInput {
  fuelTypeId: string;
  /**
   * The level at the start of day 1 (SDD Eq. 13). The stored level is read earlier (02 Nov 08:00 in the
   * seed) and used as is: a known simplification, docs/sdd-deviations.md, P5-T1. Never null: tanks without
   * a level (ERR-DATA-01) are left out before scoring.
   */
  levelL: number;
  capacityL: number;
  safetyStockL: number;
  /** The 7 forecast values in litres, day 1 first (FR-18). */
  forecastL: readonly number[];
}

/** One station to score. */
export interface StationRiskInput {
  stationId: string;
  /**
   * Road distance in km from its serving warehouse (Eq. 16, key 5). Null when it is unknown (ERR-DATA-02,
   * scenario SC-06): the tanks are still scored and the station sorts last on this key; the routing
   * engine lists a station without distances as unserved.
   */
  distanceKm: number | null;
  /** Left unserved on the previous day (Eq. 16, key 2). Set for a plan (API-11); always false for API-09. */
  carriedOver: boolean;
  tanks: readonly TankRiskInput[];
}

/** The result for one tank (FR-24, FR-28). */
export interface TankRisk {
  stationId: string;
  fuelTypeId: string;
  /**
   * Hours from the start of day 1 until the tank is empty (Eq. 14, stockout()); null when it lasts the 7
   * days. Exact, never rounded: the risk level and the ranking use this value; only the display rounds.
   */
  hoursToStockout: number | null;
  /** BR-26 from hoursToStockout (riskLevelFromHours): < 24 h high, 24–72 h medium, > 72 h low, null low. */
  riskLevel: RiskLevel;
  /** The projected level falls below the safety stock on one of the 7 days (FR-25, SDD 5.9.3). */
  needsFuel: boolean;
  /**
   * Refill to cover the week plus the safety stock, capped by the free space (BR-04), rounded down to
   * 100 L (Eq. 17). 0 when the tank does not need fuel.
   */
  refillL: number;
}

/**
 * One ranked station (FR-25). Its two fuels become one station like this:
 * - riskLevel: the highest risk level of its tanks (FR-47, highestRisk);
 * - hoursToStockout: the shortest time to stockout of its tanks (null only when no tank runs dry);
 * - refillL: the total refill quantity of its tanks.
 * A station is ranked only when at least one tank both needs fuel (FR-25) and has refillL > 0, so a
 * station with nothing to deliver never becomes a 0-litre stop (the MVP rule, sample-data planning.ts
 * priorityRanks; docs/sdd-deviations.md, P5-T1). An unranked tank keeps its own risk level in `tanks`,
 * so alerts (FR-15) are not affected.
 */
export interface StationPriority {
  stationId: string;
  riskLevel: RiskLevel;
  hoursToStockout: number | null;
  refillL: number;
  /**
   * 1 = most urgent. Sorted by (Eq. 16, FR-25): risk level high first; carried over first; hours to
   * stockout shortest first (null last); refillL largest first; distanceKm shortest first (null last);
   * station ID. Exact hours, never rounded.
   */
  rank: number;
}

export interface RiskResult {
  /** Every tank given, by station ID then fuel type ID, so the result never depends on the input order. */
  tanks: readonly TankRisk[];
  /** Only stations with a tank that needs fuel (FR-25) and has refillL > 0, rank 1 first. */
  ranking: readonly StationPriority[];
}

export interface RiskScorer {
  score(stations: readonly StationRiskInput[]): RiskResult;
}
