// The Phase 5 RiskScorer (MOD-RISK, ALG-03, SDD 5.9.3 Equations 13–17; FR-24, FR-25, BR-26, AI-16).
// Pure: no NestJS here; RiskModule binds it to RISK_SCORER. Same input, same output (NFR-13), whatever the
// order of the stations and tanks given.
import { highestRisk, riskLevelFromHours, stockout, type RiskLevel } from '@venzini/contracts';
import type {
  RiskResult,
  RiskScorer,
  StationPriority,
  StationRiskInput,
  TankRisk,
  TankRiskInput,
} from './risk-scorer';

/** Eq. 17: refills are rounded down to whole 100 L. */
const REFILL_STEP_L = 100;

const RISK_RANK: Record<RiskLevel, number> = { high: 0, medium: 1, low: 2 };

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/**
 * FR-25: the projected level L(d) = L − Σ ŷ(1..d) falls below the safety stock on one of the forecast days.
 * Exactly at the safety stock is not below.
 */
export function needsFuel(
  levelL: number,
  safetyStockL: number,
  forecastL: readonly number[],
): boolean {
  let level = levelL;
  for (const demand of forecastL) {
    level -= demand;
    if (level < safetyStockL) return true;
  }
  return false;
}

/**
 * Eq. 17: q = 100 × floor(min(S + Σ ŷ − L, K − L) ÷ 100), never negative: enough for the week plus the
 * safety stock, never more than the free space (BR-04).
 */
export function refillLitres(
  levelL: number,
  capacityL: number,
  safetyStockL: number,
  forecastL: readonly number[],
): number {
  const raw = Math.min(safetyStockL + sum(forecastL) - levelL, capacityL - levelL);
  return Math.max(0, Math.floor(raw / REFILL_STEP_L) * REFILL_STEP_L);
}

/** One tank (FR-24, FR-25): the exact hours, the risk level from them, the need and the refill. */
export function scoreTank(stationId: string, tank: TankRiskInput): TankRisk {
  const hours = stockout(tank.levelL, tank.forecastL)?.hours ?? null;
  const needs = needsFuel(tank.levelL, tank.safetyStockL, tank.forecastL);
  return {
    stationId,
    fuelTypeId: tank.fuelTypeId,
    hoursToStockout: hours,
    riskLevel: riskLevelFromHours(hours),
    needsFuel: needs,
    refillL: needs
      ? refillLitres(tank.levelL, tank.capacityL, tank.safetyStockL, tank.forecastL)
      : 0,
  };
}

interface Candidate {
  priority: Omit<StationPriority, 'rank'>;
  carriedOver: boolean;
  distanceKm: number | null;
}

/** null sorts after every number (no stockout within the horizon, or no distance: ERR-DATA-02). */
const compareNullLast = (a: number | null, b: number | null): number => {
  if (a === null || b === null) return (a === null ? 1 : 0) - (b === null ? 1 : 0);
  return a - b;
};

/**
 * Eq. 16, FR-25: risk level (high first), carried over first, hours to stockout (shortest first, null
 * last), refill (largest first), distance (shortest first, null last), station ID. Each key only breaks a
 * tie of the keys before it, so distance and volume never lower a high-risk station (AI-16).
 */
export function comparePriority(a: Candidate, b: Candidate): number {
  return (
    RISK_RANK[a.priority.riskLevel] - RISK_RANK[b.priority.riskLevel] ||
    Number(b.carriedOver) - Number(a.carriedOver) ||
    compareNullLast(a.priority.hoursToStockout, b.priority.hoursToStockout) ||
    b.priority.refillL - a.priority.refillL ||
    compareNullLast(a.distanceKm, b.distanceKm) ||
    a.priority.stationId.localeCompare(b.priority.stationId)
  );
}

/** The station from its tanks (FR-47): highest risk, shortest hours (null only if none runs dry), total refill. */
function candidate(station: StationRiskInput, tanks: readonly TankRisk[]): Candidate {
  const hours = tanks.flatMap((t) => (t.hoursToStockout === null ? [] : [t.hoursToStockout]));
  return {
    priority: {
      stationId: station.stationId,
      riskLevel: highestRisk(tanks.map((t) => t.riskLevel)),
      hoursToStockout: hours.length > 0 ? Math.min(...hours) : null,
      refillL: sum(tanks.map((t) => t.refillL)),
    },
    carriedOver: station.carriedOver,
    distanceKm: station.distanceKm,
  };
}

const byTank = (a: TankRisk, b: TankRisk) =>
  a.stationId.localeCompare(b.stationId) || a.fuelTypeId.localeCompare(b.fuelTypeId);

/** ALG-03 in Phase 5: every tank's risk, and the ranking of the stations that need fuel. */
/** Stored with every plan (plan.model_versions, TBL-18): raise it when a change can give another ranking. */
export const ALG03_VERSION = 'alg03-1.0.0';

export class Alg03RiskScorer implements RiskScorer {
  score(stations: readonly StationRiskInput[]): RiskResult {
    const ids = new Set<string>();
    const tanks: TankRisk[] = [];
    const candidates: Candidate[] = [];
    for (const station of stations) {
      if (ids.has(station.stationId)) throw new Error(`Station ${station.stationId} given twice`);
      ids.add(station.stationId);
      const scored = station.tanks.map((t) => scoreTank(station.stationId, t));
      tanks.push(...scored);
      // FR-25 and the P5-T1 rule: ranked only with a tank that needs fuel and has a refill above 0.
      if (scored.some((t) => t.needsFuel && t.refillL > 0))
        candidates.push(candidate(station, scored));
    }
    const ranking = candidates
      .sort(comparePriority)
      .map((c, i): StationPriority => ({ ...c.priority, rank: i + 1 }));
    return { tanks: tanks.sort(byTank), ranking };
  }
}
