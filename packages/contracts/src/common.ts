import { z } from 'zod';

const DATE_RULE = 'must be a date (YYYY-MM-DD)';

/**
 * True when "YYYY-MM-DD" names a real calendar day (no 31 Nov, no 29 Feb outside leap years). There is no year
 * 0000: PostgreSQL refuses it, so it would be a 500 instead of a 400.
 */
function isCalendarDay(value: string): boolean {
  if (value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * A delivery day or sales date: a local date in Africa/Tunis, YYYY-MM-DD (SDD 5.3.2, 6.5), and a real
 * calendar day, so 2026-11-31 is refused with ERR-VAL-02 like any other bad date.
 */
export const LocalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, DATE_RULE)
  .refine(isCalendarDay, DATE_RULE);
/** A request about one day: the :day of the path (API-06, API-07) or ?day= (API-P2, API-P3). */
export const DayParam = z.object({ day: LocalDate });

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "2026-11-03" → "03 Nov 2026", the day in messages (NFR-31), e.g. ERR-VAL-04's {day}. Shared by the
 * API and the MVP mock so both word it the same way.
 */
export function displayDay(day: string): string {
  return `${day.slice(8, 10)} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
}

/** An instant: ISO 8601 in UTC (SDD 5.6.1). */
export const IsoDateTime = z.iso.datetime();
/** A local wall-clock time, 24 h "HH:MM" (delivery windows). */
export const LocalTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time (HH:MM)');

export const Role = z.enum(['manager', 'dispatcher', 'admin']);
export type Role = z.infer<typeof Role>;

export const RecordStatus = z.enum(['active', 'inactive']);
export const RiskLevel = z.enum(['high', 'medium', 'low']);
export type RiskLevel = z.infer<typeof RiskLevel>;
export const Severity = z.enum(['low', 'medium', 'high']);
export type Severity = z.infer<typeof Severity>;

/** Litres are whole numbers (D-20, NFR-31). */
export const Litres = z.number().int().min(0);
/** Money in USD with 2 decimals in API responses (D-20). */
export const Usd = z.number();

/**
 * Text that PostgreSQL can hold or compare: without the NUL character, which it refuses (SEC-P6-05). Every text
 * of a request needs it; security-attacks.e2e-spec.ts finds one that forgets it.
 */
export const noNul = (text: z.ZodString) =>
  text.refine((v) => !v.includes('\0'), 'contains a character that is not allowed');

/** Longer than every ID: 16 characters in the plan tables, 36 for a user or a log entry (SDD 6.1.3). */
export const ID_MAX_LENGTH = 40;
/** An ID in a request; one that names nothing is refused later, by its endpoint. */
export const Id = noNul(z.string().min(1).max(ID_MAX_LENGTH));

export const UserRef = z.object({ id: z.string(), full_name: z.string() });

export const DriverRef = z.object({ driver_id: z.string(), full_name: z.string() });

/** Error body of every failed request (SDD 5.6.1). */
export const ErrorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    field: z.string().optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

/** Paging query of every list endpoint (SDD 5.6.1). */
export const PageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
});

/** Paged list response {items, page, page_size, total} (SDD 5.6.1). */
export const paginated = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    page: z.number().int().min(1),
    page_size: z.number().int().min(1).max(200),
    total: z.number().int().min(0),
  });

/** Header every POST, PUT, PATCH and DELETE must carry (SDD 5.6.1, CSRF). */
export const CSRF_HEADER = 'X-Requested-With';
export const CSRF_VALUE = 'venzini';
/** Response header carrying the correlation ID (SDD 5.6.1). */
export const CORRELATION_HEADER = 'X-Correlation-Id';
