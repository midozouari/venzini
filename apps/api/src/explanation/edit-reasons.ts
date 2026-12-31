// The sentences of an edited plan (MOD-EXPL, ALG-08; FR-64, FR-75, FR-80), filled from codes and values. No text
// is generated. Pure. Like plan-reasons.ts, this file declares the facts its sentences need and imports nothing
// from edit/ or routing/.
import {
  fillTemplate,
  formatLitres,
  formatNumber,
  formatSignedPct,
  formatUsd,
  roundHalfEven,
  timeOf,
} from '@venzini/contracts';

type FuelName = (fuelTypeId: string) => string;

/** The values of one risk: the shape of the edit analyzer's risks. */
export type RiskCause =
  | {
      type: 'RISK-01';
      trip: { tankerId: string };
      over: 'capacity' | 'compartments';
      loadL: number;
      capacityL: number;
      excess: readonly (readonly [fuelTypeId: string, litres: number])[];
    }
  | { type: 'RISK-02'; stationId: string; fuelTypeId: string; lateMin: number }
  | { type: 'RISK-03'; stationId: string; arrivalMin: number; openMin: number; closeMin: number }
  | { type: 'RISK-04'; stationId: string; lateMin: number }
  | { type: 'RISK-05' | 'RISK-06' | 'RISK-07'; increase: number; pct: number };

const DAY_MIN = 24 * 60;

/** "14:05", or "00:20 the next day" for a trip that ends after midnight (BR-23). */
function timeText(minutes: number): string {
  const time = timeOf(minutes % DAY_MIN);
  return minutes < DAY_MIN ? time : `${time} the next day`;
}

/** "28.6 km"; under 0.1 km the two decimals of the distance matrix, so an increase never reads 0.0. */
function kmText(hundredths: number): string {
  const km = hundredths / 100;
  return hundredths < 10 ? `${km.toFixed(2)} km` : `${roundHalfEven(km, 1).toFixed(1)} km`;
}

/** "+4.7%"; an increase that rounds to 0 is said to be small, not 0. */
const pctText = (pct: number) => (pct === 0 ? 'less than 0.1%' : formatSignedPct(pct));

/** FR-64: the reason of one risk, naming the station, the tanker or the value it is about. */
export function editRiskReason(cause: RiskCause, fuelName: FuelName): string {
  switch (cause.type) {
    case 'RISK-01':
      return overloadReason(cause, fuelName);
    case 'RISK-02':
      return fillTemplate('TPL-EDIT-02', {
        station: cause.stationId,
        fuel: fuelName(cause.fuelTypeId),
        minutes: formatNumber(cause.lateMin),
      });
    case 'RISK-03':
      return fillTemplate('TPL-EDIT-03', {
        station: cause.stationId,
        time: timeText(cause.arrivalMin),
        open: timeText(cause.openMin),
        close: timeText(cause.closeMin),
      });
    case 'RISK-04':
      return fillTemplate('TPL-EDIT-04', {
        station: cause.stationId,
        minutes: formatNumber(cause.lateMin),
      });
    case 'RISK-05':
      return fillTemplate('TPL-EDIT-05', {
        amount: kmText(cause.increase),
        pct: pctText(cause.pct),
      });
    case 'RISK-06':
      return fillTemplate('TPL-EDIT-06', {
        amount: `${formatNumber(cause.increase)} min`,
        pct: pctText(cause.pct),
      });
    case 'RISK-07':
      return fillTemplate('TPL-EDIT-07', {
        amount: formatUsd(cause.increase / 100),
        pct: pctText(cause.pct),
      });
  }
}

/** What to take off, per fuel: "2,000 L of Diesel and 500 L of Petrol 95". */
export const excessText = (
  excess: readonly (readonly [fuelTypeId: string, litres: number])[],
  fuelName: FuelName,
) => excess.map(([fuel, l]) => `${formatLitres(l)} of ${fuelName(fuel)}`).join(' and ');

/** TPL-EDIT-01, or its second text when the total fits and the compartments do not (BR-31). */
function overloadReason(
  { trip, over, loadL, capacityL, excess }: Extract<RiskCause, { type: 'RISK-01' }>,
  fuelName: FuelName,
): string {
  if (over === 'compartments')
    return fillTemplate('TPL-EDIT-01C', {
      tanker: trip.tankerId,
      excess: excessText(excess, fuelName),
    });
  return fillTemplate('TPL-EDIT-01', {
    tanker: trip.tankerId,
    load: formatLitres(loadL),
    capacity: formatLitres(capacityL),
    excess: formatLitres(excess.reduce((sum, [, l]) => sum + l, 0)),
  });
}

/** The limit of a quantity: the shape of ALG-07's answer. */
interface LimitFacts {
  maxL: number | null;
  binding: 'tanker' | 'tank' | 'warehouse' | 'unknown';
  tanker: { tankerId: string; capacityL: number; assignedOtherL: number; freeL: number };
  warehouse: { warehouseId: string; freeL: number };
}

/** FR-75: the maximum and the limit that sets it; or that the tank level is unknown. */
export function limitHint(limit: LimitFacts, stationId: string, fuel: string): string {
  if (limit.maxL === null) return fillTemplate('TPL-LIM-04', { station: stationId });
  const max = formatLitres(limit.maxL);
  // The binding limit is equal to the maximum, so its free litres are the same number.
  if (limit.binding === 'tank') return fillTemplate('TPL-LIM-02', { max, free: max });
  if (limit.binding === 'warehouse')
    return fillTemplate('TPL-LIM-03', {
      max,
      warehouse: limit.warehouse.warehouseId,
      free: max,
      fuel,
    });
  return fillTemplate('TPL-LIM-01', {
    max,
    tanker: limit.tanker.tankerId,
    free: max,
    fuel,
    capacity: formatLitres(limit.tanker.capacityL),
    assigned: formatLitres(limit.tanker.assignedOtherL),
  });
}

/** An edit of the history (TBL-23), with its values after the change. */
type EditFacts =
  | { kind: 'reorder' | 'move'; stationId: string; tankerId: string; position: number }
  | { kind: 'quantity'; stationId: string; fuel: string; litres: number };

/** FR-80: one edit in one sentence. */
export function editSummary(edit: EditFacts): string {
  if (edit.kind === 'quantity')
    return fillTemplate('TPL-HIST-03', {
      station: edit.stationId,
      fuel: edit.fuel,
      litres: formatLitres(edit.litres),
    });
  return fillTemplate(edit.kind === 'reorder' ? 'TPL-HIST-01' : 'TPL-HIST-02', {
    station: edit.stationId,
    tanker: edit.tankerId,
    position: edit.position,
  });
}

/**
 * FR-64: why the edited plan was not the recommended one. Null when the recommended plan was not both cheaper
 * and shorter, or when a cost is unknown: the sentence would not be true.
 */
export function whyNotOptimal(
  costDiffCents: number | null,
  kmDiffHundredths: number,
): string | null {
  if (costDiffCents === null || costDiffCents <= 0 || kmDiffHundredths <= 0) return null;
  return fillTemplate('TPL-WHY-01', {
    usd: formatUsd(costDiffCents / 100),
    km: kmText(kmDiffHundredths),
  });
}
