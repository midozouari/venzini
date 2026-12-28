// The words for a station whose risk is not fully known (ERR-DATA-01, FR-14): shared by the API and the mock.
import type { PlanNotes } from './plans';

/** One tank that misses its level or its forecast. */
export interface MissingTankData {
  fuel: string;
  what: PlanNotes['data_unavailable'][number]['missing'][number]['what'];
}

/**
 * One reason per station: what is missing, naming the fuel unless every tank misses the same thing
 * ("No tank level", the SDD's API-09 example; "No Diesel tank level"; "No forecast").
 */
export function dataUnavailableReason(
  missing: readonly MissingTankData[],
  tankCount: number,
): string {
  const part = (what: MissingTankData['what'], words: string) => {
    const fuels = missing.filter((m) => m.what === what).map((m) => m.fuel);
    if (fuels.length === 0) return null;
    return fuels.length === tankCount ? `No ${words}` : `No ${fuels.join(' and ')} ${words}`;
  };
  const [first, second] = [part('tank_level', 'tank level'), part('forecast', 'forecast')].filter(
    (p): p is string => p !== null,
  );
  return second ? `${first}; ${second.charAt(0).toLowerCase()}${second.slice(1)}` : first!;
}
