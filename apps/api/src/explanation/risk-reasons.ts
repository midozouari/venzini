// The risk reasons (MOD-EXPL, ALG-08, FR-27): the TPL-RISK-H family filled with fillTemplate. No text is
// generated. Pure. Risk uses Explanation, never the opposite (P6-T0): this file imports nothing from risk/.
import { fillTemplate } from '@venzini/contracts';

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
