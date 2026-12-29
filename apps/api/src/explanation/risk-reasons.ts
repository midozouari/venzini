// The risk reasons (MOD-EXPL, ALG-08, FR-27): the TPL-RISK family filled with fillTemplate. No text is generated.
// Pure. Risk uses Explanation, never the opposite (P6-T0): this file imports nothing from risk/.
import { fillTemplate, type RiskLevel } from '@venzini/contracts';

/**
 * The FR-27 reason of a high-risk tank (TPL-RISK-H family, catalogue tpl-1.3.0), always true:
 * an empty tank; less than 1 hour; exactly 1 whole hour (singular); otherwise whole hours rounded down.
 */
export function highRiskReason(
  stationId: string,
  fuelName: string,
  levelL: number,
  hours: number,
): string {
  const values = { station: stationId, fuel: fuelName };
  if (levelL <= 0) return fillTemplate('TPL-RISK-HE', values);
  const whole = Math.floor(hours);
  if (whole < 1) return fillTemplate('TPL-RISK-H0', values);
  if (whole === 1) return fillTemplate('TPL-RISK-H1', values);
  return fillTemplate('TPL-RISK-H', { ...values, hours: whole });
}

/** The station's most urgent fuel, as the reason of its stop needs it. */
export interface StopRisk {
  stationId: string;
  riskLevel: RiskLevel;
  /** Time to stockout as API-09 counts it; null when the tank lasts the 7 days. */
  hours: number | null;
  /** Null when not known: the reason then gives only the risk level and the time to stockout. */
  fuelName: string | null;
  levelL: number | null;
}

/** "14 hours", "1 hour", "less than 1 hour" or "more than 7 days": whole hours, rounded down. */
function timeToStockout(hours: number | null): string {
  if (hours === null) return 'more than 7 days';
  const whole = Math.floor(hours);
  if (whole < 1) return 'less than 1 hour';
  return whole === 1 ? '1 hour' : `${whole} hours`;
}

/** The FR-27 reason of a stop, for every risk level; TPL-RISK-G when a detail is missing. */
export function stopReason({ stationId, riskLevel, hours, fuelName, levelL }: StopRisk): string {
  if (fuelName !== null && levelL !== null) {
    const values = { station: stationId, fuel: fuelName };
    if (riskLevel === 'low') return fillTemplate('TPL-RISK-L', values);
    if (hours !== null)
      return riskLevel === 'high'
        ? highRiskReason(stationId, fuelName, levelL, hours)
        : fillTemplate('TPL-RISK-M', { ...values, hours: Math.floor(hours) });
  }
  return fillTemplate('TPL-RISK-G', {
    station: stationId,
    level: riskLevel,
    time: timeToStockout(hours),
  });
}
