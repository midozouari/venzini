// Tunisian calendar of the v1 history (P2-T5): fixed public holidays and the Islamic holidays, whose
// dates move about 11 days earlier each year. The Islamic dates below are APPROXIMATE (astronomical
// estimates; the official dates are announced on the moon sighting and can differ by a day). They are
// fake sample data, good enough to give the history realistic moving holidays.
import { addDays, dayRange } from '../dates';
import { HOLIDAYS } from '../master';
import { HISTORY_RULES } from './rules';

/** Ramadan (first and last day), approximate. */
export const RAMADAN = [
  { from: '2024-03-11', to: '2024-04-09' },
  { from: '2025-03-01', to: '2025-03-29' },
  { from: '2026-02-18', to: '2026-03-19' },
] as const;

/** Eid al-Fitr (2 days) and Eid al-Adha (3 days), first day, approximate. */
export const EID_AL_FITR = ['2024-04-10', '2025-03-30', '2026-03-20'] as const;
export const EID_AL_ADHA = ['2024-06-16', '2025-06-06', '2026-05-27'] as const;
export const ISLAMIC_NEW_YEAR = ['2024-07-07', '2025-06-26', '2026-06-16'] as const;
export const MOULED = ['2024-09-15', '2025-09-04', '2026-08-25'] as const;

export interface CalendarDay {
  /** Multiplier of all calendar effects of the day. */
  factor: number;
  /** Holiday (a day off) or a notable period, as stored in external_factor (kind calendar). */
  entry: { holiday: boolean; name: string } | null;
  /** Every effect applied, for truth.csv. */
  effects: string[];
}

function spanDays(first: string, length: number): string[] {
  return Array.from({ length }, (_, i) => addDays(first, i));
}

const rules = HISTORY_RULES.calendar;

/** Named holidays (days off): fixed public holidays and the Islamic ones. */
function holidayName(day: string): string | null {
  const fixed = HOLIDAYS[day.slice(5)];
  if (fixed) return fixed;
  for (const first of EID_AL_FITR) if (spanDays(first, 2).includes(day)) return 'Eid al-Fitr';
  for (const first of EID_AL_ADHA) if (spanDays(first, 3).includes(day)) return 'Eid al-Adha';
  if ((ISLAMIC_NEW_YEAR as readonly string[]).includes(day)) return 'Islamic New Year';
  if ((MOULED as readonly string[]).includes(day)) return 'Mouled';
  return null;
}

export function calendarDay(day: string): CalendarDay {
  const effects: string[] = [];
  let factor = 1;
  const apply = (name: string, f: number) => {
    effects.push(name);
    factor *= f;
  };

  if (HOLIDAYS[day.slice(5)]) apply('public_holiday', rules.publicHoliday);
  if (HOLIDAYS[addDays(day, 1).slice(5)])
    apply('day_before_public_holiday', rules.dayBeforePublicHoliday);
  const ramadan = RAMADAN.some((r) => day >= r.from && day <= r.to);
  if (ramadan) apply('ramadan', rules.ramadan);
  const eidDays = [
    ...EID_AL_FITR.flatMap((d) => spanDays(d, 2)),
    ...EID_AL_ADHA.flatMap((d) => spanDays(d, 3)),
  ];
  if (eidDays.includes(day)) apply('eid', rules.eid);
  const eidFirsts = [...EID_AL_FITR, ...EID_AL_ADHA];
  if (eidFirsts.some((d) => day === addDays(d, -1) || day === addDays(d, -2)))
    apply('two_days_before_eid', rules.twoDaysBeforeEid);
  if ((ISLAMIC_NEW_YEAR as readonly string[]).includes(day))
    apply('islamic_new_year', rules.islamicNewYear);
  if ((MOULED as readonly string[]).includes(day)) apply('mouled', rules.mouled);

  const name = holidayName(day);
  const entry = name
    ? { holiday: true, name }
    : ramadan
      ? { holiday: false, name: 'Ramadan' }
      : null;
  return { factor, entry, effects };
}

/** Every calendar day of a range, for tests and the rules document. */
export function calendarRange(from: string, to: string): Map<string, CalendarDay> {
  return new Map(dayRange(from, to).map((d) => [d, calendarDay(d)]));
}
