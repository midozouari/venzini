// Local dates (YYYY-MM-DD): plain calendar arithmetic, and to and from PostgreSQL `date` columns, which Prisma
// reads as midnight UTC.
import { DISPLAY_TIME_ZONE, LocalDate } from '@venzini/contracts';

/** The `date` value of a local date; refuses anything that is not a real YYYY-MM-DD day (LocalDate). */
export function toDbDate(day: string): Date {
  if (!LocalDate.safeParse(day).success) throw new RangeError(`Not a real day: ${day}`);
  return new Date(`${day}T00:00:00.000Z`);
}

/** The local date of a `date` column. */
export function fromDbDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return fromDbDate(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000));
}

/** The local date in Tunis (SDD 5.3.2). */
export function localDate(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: DISPLAY_TIME_ZONE }).format(at);
}

/** Day 1 of the forecasts: the day after the latest sales, or after today for a network without any sales. */
export function firstForecastDay(latestSales: string | null, now: Date): string {
  return addDays(latestSales ?? localDate(now), 1);
}

/** Every day from `from` to `to`, both included; empty when `to` is before `from`. */
export function dayRange(from: string, to: string): string[] {
  const days: string[] = [];
  const end = toDbDate(to).getTime();
  for (let t = toDbDate(from).getTime(); t <= end; t += 86_400_000)
    days.push(fromDbDate(new Date(t)));
  return days;
}

/**
 * The instant `minutes` after 00:00 Tunis time on a delivery day (SDD 6.5); a trip may end after midnight.
 * Tunisia has used UTC+01:00 all year since 2009 (no daylight saving).
 */
export function tunisInstant(day: string, minutes: number): Date {
  return new Date(toDbDate(day).getTime() + (minutes - 60) * 60_000);
}

/** Minutes after midnight of a local time "HH:MM". */
export function minutesOf(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** The "HH:MM" of a PostgreSQL `time` column (Prisma reads it as 1970-01-01T..Z). */
export function fromDbTime(time: Date): string {
  return time.toISOString().slice(11, 16);
}

/** The PostgreSQL `time` value of "HH:MM" (Prisma writes it from 1970-01-01T..Z). */
export function toDbTime(time: string): Date {
  return new Date(`1970-01-01T${time}:00.000Z`);
}
