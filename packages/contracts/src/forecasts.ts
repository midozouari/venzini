// API-10 · Forecast and API-19 · Totals (SDD 5.6.4, TBL-17).
import { z } from 'zod';
import { LocalDate } from './common';

export const ForecastDay = z.object({
  date: LocalDate,
  litres: z.number().int().min(0),
  confidence: z.number().int().min(0).max(100),
  band_low: z.number().int().min(0),
  band_high: z.number().int().min(0),
});

export const FactorName = z.enum([
  'recent_sales',
  'previous_orders',
  'current_tank_level',
  'seasonality',
  'weather',
  'local_events',
  'calendar',
]);

export const Factor = z.object({
  factor: FactorName,
  /** Signed average effect over the week, % (ALG-01 Equation 7). */
  impact_pct: z.number(),
  available: z.boolean(),
  explanation: z.string(),
});

export const Forecast = z.object({
  forecast_id: z.string(),
  station_id: z.string(),
  fuel_type_id: z.string(),
  reference_date: LocalDate,
  /** Always 'ok': the final SRS has no manual planning (FR-83); no usable sales is 422 ERR-DATA-01. */
  status: z.literal('ok'),
  model_version: z.string(),
  baseline: z.enum(['own', 'similar_stations']),
  baseline_note: z.string().nullable(),
  daily: z.array(ForecastDay).length(7),
  overall_confidence: z.number().int().min(0).max(100),
  uncertain: z.boolean(),
  uncertain_reason: z.string().nullable(),
  factors: z.array(Factor),
  recent_actuals: z.array(z.object({ date: LocalDate, litres: z.number().int().min(0) })),
});
export type Forecast = z.infer<typeof Forecast>;

/** A station, fuel type or warehouse ID in a query: the station ID format (API-05), varchar(12). */
const QueryId = z
  .string()
  .regex(/^[A-Z0-9-]{2,12}$/, 'must be an ID of 2 to 12 capital letters, digits or dashes');

export const ForecastQuery = z.object({
  station: QueryId,
  fuel: QueryId,
  ref_date: LocalDate.optional(),
});

export const TotalsLevel = z.enum(['network', 'warehouse']);

export const TotalsQuery = z.object({
  level: TotalsLevel,
  fuel: QueryId,
  warehouse: QueryId.optional(),
});

export const TotalsDay = z.object({
  date: LocalDate,
  total_l: z.number().int(),
  band_low: z.number().int(),
  band_high: z.number().int(),
  uncertain_share_pct: z.number(),
});

export const ForecastTotals = z.object({
  level: TotalsLevel,
  fuel_type_id: z.string(),
  reference_date: LocalDate,
  /**
   * One group per warehouse; one group with warehouse_id null for the network level. At warehouse level a
   * manager also gets a null group for active stations without a serving warehouse, so the warehouse
   * totals add up to the network total (never shown to a dispatcher, D-17).
   */
  groups: z.array(z.object({ warehouse_id: z.string().nullable(), days: z.array(TotalsDay) })),
  /**
   * Stations left out because they have no usable sales (ERR-DATA-01), FR-85. Always empty for a
   * dispatcher, who never sees a station-level value (D-17); excluded_count still counts them.
   */
  excluded: z.array(z.object({ station_id: z.string(), reason: z.string() })),
  excluded_count: z.number().int().min(0),
});
export type ForecastTotals = z.infer<typeof ForecastTotals>;
