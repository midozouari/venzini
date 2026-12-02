// The "true rules" of the v1 sales history (P2-T5). Everything the generator does to the numbers is
// written here, so a forecasting model (Phase 5, TC-AI-01) can later be measured on how well it
// rediscovers them. docs/sample-data-rules.md explains every value. Fake data only.
import { addDays } from '../dates';
import { REFERENCE_DATE, type FuelId } from '../master';

/** Three years of history, an intentional deviation from FR-74's 365 days (approved in P2-T5). */
export const HISTORY_START = addDays(REFERENCE_DATE, -1095); // 2023-11-03
export const HISTORY_END = REFERENCE_DATE; // 2026-11-02
/** The last 28 days are held back for the forecast evaluation (SDD 8.2, TC-AI-01). */
export const HOLDOUT_DAYS = 28;
export const HOLDOUT_START = addDays(HISTORY_END, -(HOLDOUT_DAYS - 1)); // 2026-10-06

export type Archetype = 'commuter' | 'mixed' | 'leisure';

/** Weekday multipliers, Monday … Sunday. Each profile averages 1.00. */
export const WEEKLY_PROFILE: Record<Archetype, readonly number[]> = {
  commuter: [1.06, 1.06, 1.05, 1.06, 1.04, 0.92, 0.81],
  mixed: [0.98, 0.99, 1.0, 1.02, 1.08, 1.04, 0.89],
  leisure: [0.92, 0.92, 0.94, 0.98, 1.1, 1.12, 1.02],
};

export interface StationProfile {
  archetype: Archetype;
  /** Share of the network's summer peak (1 = average). */
  summer: number;
  /** Station trend on top of the network trend, per year. */
  drift: number;
  /** Standard deviation of the log noise. */
  noise: number;
}

/** Per-station truth. Base litres come from the size class (master.ts SIZE_PROFILE) × 0.95–1.05. */
export const STATION_PROFILES: Record<string, StationProfile> = {
  ST001: { archetype: 'commuter', summer: 0.9, drift: 0.02, noise: 0.07 },
  ST002: { archetype: 'leisure', summer: 1.4, drift: 0.04, noise: 0.09 },
  ST003: { archetype: 'commuter', summer: 0.9, drift: 0.0, noise: 0.07 },
  ST004: { archetype: 'commuter', summer: 0.8, drift: 0.03, noise: 0.06 },
  ST005: { archetype: 'mixed', summer: 1.0, drift: -0.01, noise: 0.08 },
  ST006: { archetype: 'mixed', summer: 1.0, drift: 0.01, noise: 0.07 },
  ST007: { archetype: 'mixed', summer: 1.1, drift: 0.0, noise: 0.08 },
  ST008: { archetype: 'commuter', summer: 0.8, drift: -0.02, noise: 0.06 },
  ST009: { archetype: 'mixed', summer: 1.0, drift: 0.02, noise: 0.08 },
  ST010: { archetype: 'leisure', summer: 1.2, drift: 0.05, noise: 0.09 },
  ST011: { archetype: 'commuter', summer: 0.8, drift: 0.01, noise: 0.06 },
  ST012: { archetype: 'mixed', summer: 1.0, drift: 0.0, noise: 0.07 },
  ST013: { archetype: 'commuter', summer: 0.9, drift: -0.03, noise: 0.07 },
  ST014: { archetype: 'mixed', summer: 1.0, drift: 0.01, noise: 0.08 },
  ST015: { archetype: 'leisure', summer: 1.3, drift: 0.03, noise: 0.1 },
  ST016: { archetype: 'mixed', summer: 1.1, drift: 0.0, noise: 0.08 },
  ST017: { archetype: 'mixed', summer: 1.0, drift: -0.01, noise: 0.08 },
  ST018: { archetype: 'leisure', summer: 1.2, drift: 0.02, noise: 0.09 },
  ST019: { archetype: 'commuter', summer: 0.9, drift: 0.02, noise: 0.07 },
  ST020: { archetype: 'leisure', summer: 1.3, drift: 0.04, noise: 0.1 },
};

export const HISTORY_RULES = {
  /** Base litres per series = size-class daily litres × uniform(0.95, 1.05); level at HISTORY_END. */
  baseSpread: [0.95, 1.05] as const,
  /** Trend: × (1 + (network + drift) × years since HISTORY_END); years are negative in the past. */
  networkTrendPerYear: 0.02,
  /** Yearly: × (1 + a × summer × cos(2π(d − peak)/365.25) + b × cos(4π(d − peak)/365.25)), d = day of year. */
  yearly: { a: 0.12, b: 0.03, peakDayOfYear: 210 },
  /** Calendar (national, multiplied together when several apply on one day). */
  calendar: {
    publicHoliday: 0.88,
    dayBeforePublicHoliday: 1.08,
    ramadan: 0.94,
    eid: 0.75,
    twoDaysBeforeEid: 1.2,
    islamicNewYear: 0.9,
    mouled: 0.9,
  },
  /** Weather of the station's region (the external_factor weather row of that day). */
  weather: { rain: 0.93, hotFromC: 33, hot: 1.03, coldUpToC: 8, cold: 0.97 },
  /** Weather rows are missing on about 1% of region-days; a missing row has no effect. */
  weatherMissingChance: 0.01,
  /** Local events: × (1 + impact_pct / 100), exactly the impact_pct of the event row. */
  eventChancePerRegionDay: 0.04,
  /** Noise: × exp(e − σ²/2), e(t) = ρ e(t−1) + √(1 − ρ²) σ z, z ~ N(0, 1), σ = profile noise. */
  noiseAutocorrelation: 0.3,
  /** Outliers on about 0.4% of series-days, half pump outages, half fleet fills. */
  outlierChance: 0.004,
  outage: [0.3, 0.6] as const,
  fleetFill: [1.6, 2.0] as const,
  /** About 1.5% of series-days are missing (no row). */
  missingChance: 0.015,
  /** A 6-day station outage with no sales rows (both fuels). */
  outageGap: { station: 'ST009', from: '2025-02-10', to: '2025-02-15' },
  /** FR-83: ST020 Petrol 95 has sales only for its last 10 days (as in the MVP). */
  shortHistory: { station: 'ST020', fuel: 'P95' as FuelId, days: 10 },
} as const;

/** Local event types: name and impact_pct (negative = fewer sales). */
export const EVENT_TYPES = [
  { name: 'A football match', impact_pct: 8 },
  { name: 'A local festival', impact_pct: 6 },
  { name: 'A trade fair', impact_pct: 5 },
  { name: 'A concert', impact_pct: 4 },
  { name: 'Road works nearby', impact_pct: -8 },
  { name: 'A marathon with roads closed', impact_pct: -10 },
] as const;
