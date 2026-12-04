// Local dates (YYYY-MM-DD) to and from PostgreSQL `date` columns, which Prisma reads as midnight UTC.
import { LocalDate } from '@venzini/contracts';

/** The `date` value of a local date; refuses anything that is not YYYY-MM-DD or not a real day. */
export function toDbDate(day: string): Date {
  const parsed = LocalDate.parse(day);
  const date = new Date(`${parsed}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== parsed)
    throw new RangeError(`Not a real day: ${day}`);
  return date;
}

/** The local date of a `date` column. */
export function fromDbDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Every day from `from` to `to`, both included; empty when `to` is before `from`. */
export function dayRange(from: string, to: string): string[] {
  const days: string[] = [];
  const end = toDbDate(to).getTime();
  for (let t = toDbDate(from).getTime(); t <= end; t += 86_400_000)
    days.push(fromDbDate(new Date(t)));
  return days;
}

/** The "HH:MM" of a PostgreSQL `time` column (Prisma reads it as 1970-01-01T..Z). */
export function fromDbTime(time: Date): string {
  return time.toISOString().slice(11, 16);
}

/** The PostgreSQL `time` value of "HH:MM" (Prisma writes it from 1970-01-01T..Z). */
export function toDbTime(time: string): Date {
  return new Date(`1970-01-01T${time}:00.000Z`);
}
