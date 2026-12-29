// API-06 to API-08 and API-P3: daily resources and trips (SDD 5.6.3).
import { z } from 'zod';
import { DriverRef, IsoDateTime, LocalDate, noNul, PageQuery, paginated, UserRef } from './common';

export const OpenTrip = z.object({ route_id: z.string(), delivery_day: LocalDate });

export const ResourceTanker = z.object({
  tanker_id: z.string(),
  capacity_l: z.number().int().positive(),
  compartments: z.array(z.number().int().positive()),
  home_warehouse_id: z.string(),
  available: z.boolean(),
  /** A trip of this tanker that has departed and not returned (WARN-RES-01). */
  open_trip: OpenTrip.nullable(),
});

export const ResourceDriver = z.object({
  driver_id: z.string(),
  full_name: z.string(),
  home_warehouse_id: z.string(),
  available: z.boolean(),
});

export const StockRow = z.object({
  warehouse_id: z.string(),
  fuel_type_id: z.string(),
  stock_l: z.number().int().min(0),
});

export const Resources = z.object({
  delivery_day: LocalDate,
  resource_version_id: z.string(),
  version_no: z.number().int().min(1),
  locked: z.boolean(),
  updated_by: UserRef,
  updated_at: IsoDateTime,
  tankers: z.array(ResourceTanker),
  drivers: z.array(ResourceDriver),
  stock: z.array(StockRow),
});
export type Resources = z.infer<typeof Resources>;

/** Largest stock a warehouse_stock row holds (stock_l is a PostgreSQL integer). */
export const STOCK_MAX_L = 2_147_483_647;

/** Any text: one that names nothing is refused with its row (resource-save.rules.ts). */
const ResourceId = noNul(z.string().min(1));

export const SaveResourcesRequest = z.strictObject({
  tankers: z.array(z.strictObject({ tanker_id: ResourceId, available: z.boolean() })),
  drivers: z.array(z.strictObject({ driver_id: ResourceId, available: z.boolean() })),
  stock: z.array(
    z.strictObject({
      warehouse_id: ResourceId,
      fuel_type_id: ResourceId,
      // Upper limit = the PostgreSQL integer column of TBL-14, so a larger value is a 400, not a 500.
      stock_l: z
        .number()
        .int('must be a whole number')
        .min(0, 'must be 0 or more')
        .max(STOCK_MAX_L, 'must be 2,147,483,647 or less'),
    }),
  ),
});
export type SaveResourcesRequest = z.infer<typeof SaveResourcesRequest>;

export const ResourceWarning = z.object({
  code: z.literal('WARN-RES-01'),
  tanker_id: z.string(),
  route_id: z.string(),
  message: z.string(),
});
export type ResourceWarning = z.infer<typeof ResourceWarning>;

export const SaveResourcesResponse = z.object({
  resource_version_id: z.string(),
  version_no: z.number().int(),
  warnings: z.array(ResourceWarning),
});
export type SaveResourcesResponse = z.infer<typeof SaveResourcesResponse>;

// Trips (SM-03)
export const TripStatus = z.enum(['planned', 'departed', 'returned', 'cancelled']);
export type TripStatus = z.infer<typeof TripStatus>;

export const Trip = z.object({
  route_id: z.string(),
  plan_id: z.string(),
  delivery_day: LocalDate,
  trip_no: z.number().int().min(1).max(2),
  tanker_id: z.string(),
  driver: DriverRef,
  home_warehouse_id: z.string(),
  est_departure: IsoDateTime,
  est_return: IsoDateTime,
  actual_departure: IsoDateTime.nullable(),
  actual_return: IsoDateTime.nullable(),
  trip_status: TripStatus,
  /** Actual minus estimated duration (FR-84). */
  time_gap_min: z.number().int().nullable(),
  time_gap_pct: z.number().nullable(),
  cancel_reason: z.string().nullable(),
});
export type Trip = z.infer<typeof Trip>;

export const TripList = paginated(Trip);
export type TripList = z.infer<typeof TripList>;

export const DayQuery = z.object({ day: LocalDate });

/** API-P3 query: the delivery day and the page (SDD 5.6.1: page 1, page_size 50 by default, max 200). */
export const TripsQuery = DayQuery.extend(PageQuery.shape);
export type TripsQuery = z.infer<typeof TripsQuery>;

/** Longest cancel reason (SDD API-08, TBL-19 cancel_reason varchar(200)). */
export const CANCEL_REASON_MAX = 200;

/** API-08 times: one or both; `cancel` is left out (it only picks this form, see UpdateTripRequest). */
export const RecordTripTimesRequest = z
  .strictObject({
    cancel: z.undefined().optional(),
    actual_departure: IsoDateTime.optional(),
    actual_return: IsoDateTime.optional(),
  })
  .refine((v) => v.actual_departure !== undefined || v.actual_return !== undefined, {
    message: 'give a departure or a return time',
  });

/** API-08 cancel, only while the trip is planned (SM-03); the reason is stored trimmed. */
export const CancelTripRequest = z.strictObject({
  cancel: z.literal(true),
  reason: noNul(
    z
      .string()
      .trim()
      .min(1)
      .max(CANCEL_REASON_MAX, `must be ${CANCEL_REASON_MAX} characters or less`),
  ),
});

/**
 * API-08 body: the `cancel` key picks the form, so an error names the field that broke the rule
 * (e.g. `reason`), not just "Request" as a plain union of the two forms would.
 */
export const UpdateTripRequest = z.discriminatedUnion(
  'cancel',
  [CancelTripRequest, RecordTripTimesRequest],
  {
    error: (issue) =>
      issue.code === 'invalid_union' ? 'must be true to cancel the trip' : undefined,
  },
);
export type UpdateTripRequest = z.infer<typeof UpdateTripRequest>;
