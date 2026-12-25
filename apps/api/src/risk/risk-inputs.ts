// The ALG-03 input of the active stations, shared by the network overview (API-09) and the plan (API-11).
import type { Station } from '../data/data.types';
import type { StationRiskInput } from './engine/risk-scorer';

/** The level and the 7 forecast values of a tank; null = unknown (ERR-DATA-01). */
export interface TankFacts {
  levelL: number | null;
  forecastL: readonly number[] | null;
}

/**
 * Only the tanks with a level and a forecast; the others are reported, never guessed. `ranking` gives the
 * two Equation 16 keys that only a plan knows (API-09 does not rank).
 */
export function riskInputs(
  stations: readonly Station[],
  factsOf: (stationId: string, fuelTypeId: string) => TankFacts,
  ranking: (station: Station) => Pick<StationRiskInput, 'distanceKm' | 'carriedOver'> = () => ({
    distanceKm: null,
    carriedOver: false,
  }),
): StationRiskInput[] {
  return stations
    .map((s) => ({
      stationId: s.station_id,
      ...ranking(s),
      tanks: s.tanks.flatMap((t) => {
        const { levelL, forecastL } = factsOf(s.station_id, t.fuel_type_id);
        if (levelL === null || forecastL === null) return [];
        return [
          {
            fuelTypeId: t.fuel_type_id,
            levelL,
            capacityL: t.capacity_l,
            safetyStockL: t.safety_stock_l,
            forecastL,
          },
        ];
      }),
    }))
    .filter((s) => s.tanks.length > 0);
}
