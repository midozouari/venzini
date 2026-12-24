import { Inject, Injectable } from '@nestjs/common';
import { DISPLAY_TIME_ZONE, type Network } from '@venzini/contracts';
import { Clock } from '../core/clock/clock';
import { ReferenceDataRepository } from '../data/reference-data.repository';
import { ForecastService } from '../forecast/forecast.service';
import { ResourceService } from '../resources/resource.service';
import type { RiskScorer, StationRiskInput } from './engine/risk-scorer';
import { buildNetwork, tankKey } from './network-view';
import { PlanStatusRepository } from './plan-status.repository';
import { RISK_SCORER } from './risk.tokens';

const DAY_MS = 86_400_000;
const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
/** The local date in Tunis (SDD 5.3.2), as YYYY-MM-DD. */
const localDate = (at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: DISPLAY_TIME_ZONE }).format(at);

/**
 * RiskService (MOD-RISK, SDD 5.9.3, 5.6.4): API-09 the network overview. Levels, risks and alerts describe
 * the present: the tank level is only known now, so they use the forecasts at the default reference date
 * (the latest sales date, ForecastService.latestForecasts). `day` only selects that day's resources and
 * plan status. No ranking and no distances are read here (Phase 6).
 */
@Injectable()
export class RiskService {
  constructor(
    @Inject(RISK_SCORER) private readonly scorer: RiskScorer,
    private readonly reference: ReferenceDataRepository,
    private readonly forecasts: ForecastService,
    private readonly resources: ResourceService,
    private readonly plans: PlanStatusRepository,
    private readonly clock: Clock,
  ) {}

  /** API-09. `day` defaults to the reference date + 1 (03 Nov 2026 on the seed). */
  async network(asked?: string): Promise<Network> {
    const now = this.clock.now();
    const [stations, tanks, reference, tankers, latest] = await Promise.all([
      this.reference.stations({ status: 'active' }),
      this.reference.tanks({ status: 'active' }),
      this.reference.reference(),
      this.reference.tankers({ status: 'active' }),
      this.reference.latestSalesDate(),
    ]);
    const day = asked ?? nextDay(latest ?? localDate(now));
    const levelOf = new Map(
      tanks.map((t) => [tankKey(t.station_id, t.fuel_type_id), t.current_level_l]),
    );
    const known = (stationId: string, fuelTypeId: string) =>
      (levelOf.get(tankKey(stationId, fuelTypeId)) ?? null) !== null;

    const fuels = reference.fuel_types.map((f) => ({ id: f.fuel_type_id, name: f.name }));
    const [forecasts, resources, planStatus] = await Promise.all([
      this.forecasts.latestForecasts(stations, fuels, known),
      this.resources.latestVersion(day),
      this.plans.currentStatus(day),
    ]);

    // Score only the tanks with a level and a forecast; the others are reported, never guessed.
    const forecastOf = new Map(
      forecasts.map((f) => [tankKey(f.stationId, f.fuelTypeId), f.forecastL]),
    );
    const input: StationRiskInput[] = stations
      .map((s) => ({
        stationId: s.station_id,
        distanceKm: null,
        carriedOver: false,
        tanks: s.tanks.flatMap((t) => {
          const key = tankKey(s.station_id, t.fuel_type_id);
          const level = levelOf.get(key) ?? null;
          const forecastL = forecastOf.get(key) ?? null;
          if (level === null || forecastL === null) return [];
          return [
            {
              fuelTypeId: t.fuel_type_id,
              levelL: level,
              capacityL: t.capacity_l,
              safetyStockL: t.safety_stock_l,
              forecastL,
            },
          ];
        }),
      }))
      .filter((s) => s.tanks.length > 0);

    return buildNetwork({
      day,
      now,
      stations,
      tanks,
      fuelNames: new Map(fuels.map((f) => [f.id, f.name])),
      noForecast: new Set(
        forecasts
          .filter((f) => f.forecastL === null)
          .map((f) => tankKey(f.stationId, f.fuelTypeId)),
      ),
      risks: this.scorer.score(input).tanks,
      warehouses: reference.warehouses,
      activeTankerIds: tankers.map((t) => t.tanker_id),
      resources,
      planStatus,
    });
  }
}
