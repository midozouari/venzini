// Provider interfaces IF-WEATHER, IF-EVENTS and IF-DIST (SDD 5.6.6, NFR-15). Each external data source is
// reached through exactly one of these interfaces in DataModule; v1 binds each to a simulated adapter, and
// a real adapter can be bound later with PROVIDER_WEATHER, PROVIDER_EVENTS or PROVIDER_DIST, with no change
// to other modules or the UI (NFR-12). Missing data is a value here, never an exception.
import { z } from 'zod';
import { LocalDate } from './common';

/** The only adapter v1 has for each provider (SDD 5.11.2). */
export const ProviderSource = z.enum(['simulated']);
export type ProviderSource = z.infer<typeof ProviderSource>;

/** Weather conditions in the simulated data (external_factor value, SDD 5.5.3). */
export const WeatherCondition = z.enum(['sunny', 'cloudy', 'rain']);
export type WeatherCondition = z.infer<typeof WeatherCondition>;

/** The weather value stored in external_factor (kind = weather). */
export const WeatherValue = z.object({ temp_c: z.number(), condition: WeatherCondition });

/**
 * One day of weather. A day without weather is "not available": the forecast lowers its confidence and
 * names the input (SDD 5.6.6, ERR-AI-02).
 */
export const WeatherDay = z.discriminatedUnion('available', [
  z.object({
    date: LocalDate,
    available: z.literal(true),
    temp_c: z.number(),
    condition: WeatherCondition,
  }),
  z.object({
    date: LocalDate,
    available: z.literal(false),
    code: z.literal('ERR-AI-02'),
    input: z.literal('weather'),
  }),
]);
export type WeatherDay = z.infer<typeof WeatherDay>;

/** A local event: its demand impact in % (SDD 5.6.6). A day without event has none (impact 0%). */
export const LocalEvent = z.object({
  date: LocalDate,
  name: z.string().min(1),
  impact_pct: z.number(),
});
export type LocalEvent = z.infer<typeof LocalEvent>;

/** The event value stored in external_factor (kind = event). */
export const EventValue = LocalEvent.omit({ date: true });

/** Road distance and driving time from one point to another (TBL-25). */
export const DistancePair = z.object({
  from: z.string(),
  to: z.string(),
  km: z.number().positive(),
  minutes: z.number().int().positive(),
});
export type DistancePair = z.infer<typeof DistancePair>;

/**
 * km and minutes for every ordered pair of the requested points (SDD 5.6.6). A point without a full set
 * of pairs is listed in `missing`: the station is left out of the plan with ERR-DATA-02, and the pairs
 * only cover the points that are not missing.
 */
export const DistanceMatrix = z.object({
  points: z.array(z.string()),
  pairs: z.array(DistancePair),
  missing: z.array(z.object({ point_id: z.string(), code: z.literal('ERR-DATA-02') })),
});
export type DistanceMatrix = z.infer<typeof DistanceMatrix>;

/** IF-WEATHER: one entry for every day from `from` to `to`, both included. */
export interface WeatherProvider {
  daily(area: string, from: string, to: string): Promise<WeatherDay[]>;
}

/** IF-EVENTS: the events of the area between `from` and `to`, both included. */
export interface EventsProvider {
  events(area: string, from: string, to: string): Promise<LocalEvent[]>;
}

/** IF-DIST: the distance matrix of the given stations and warehouses. */
export interface DistanceProvider {
  matrix(pointIds: string[]): Promise<DistanceMatrix>;
}
