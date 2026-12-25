import { describe, expect, it } from 'vitest';
import { DISPLAY_TIME_ZONE } from '@venzini/contracts';
import {
  dayRange,
  fromDbDate,
  fromDbTime,
  minutesOf,
  toDbDate,
  toDbTime,
  tunisInstant,
} from './dates';

describe('local dates and times of the database', () => {
  it('maps a local date to its date column and back', () => {
    expect(toDbDate('2026-11-03').toISOString()).toBe('2026-11-03T00:00:00.000Z');
    expect(fromDbDate(new Date('2026-11-03T00:00:00Z'))).toBe('2026-11-03');
  });

  it('refuses a value that is not a real day', () => {
    expect(() => toDbDate('03/11/2026')).toThrow();
    expect(() => toDbDate('2026-02-30')).toThrow(RangeError);
  });

  it('lists every day of a range, both ends included, across a month end', () => {
    expect(dayRange('2026-10-30', '2026-11-02')).toEqual([
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
    ]);
    expect(dayRange('2026-11-03', '2026-11-02')).toEqual([]);
  });

  it('reads a time column as 24 h HH:MM', () => {
    expect(fromDbTime(new Date('1970-01-01T05:00:00Z'))).toBe('05:00');
    expect(fromDbTime(new Date('1970-01-01T20:30:00Z'))).toBe('20:30');
  });

  it('writes HH:MM as a time value and reads it back unchanged (00:00, 23:59)', () => {
    for (const t of ['00:00', '06:00', '23:59']) expect(fromDbTime(toDbTime(t))).toBe(t);
  });
});

describe('tunisInstant and minutesOf (SDD 6.5)', () => {
  it.each([
    ['2026-11-03', 0, '2026-11-02T23:00:00.000Z'],
    ['2026-11-03', 330, '2026-11-03T04:30:00.000Z'],
    ['2026-11-03', 1500, '2026-11-04T00:00:00.000Z'],
  ])('%s + %i min is %s', (day, minutes, iso) => {
    expect(tunisInstant(day, minutes).toISOString()).toBe(iso);
  });

  it.each(['2026-01-15', '2026-07-15'])('agrees with the display time zone on %s', (day) => {
    const shown = new Intl.DateTimeFormat('en-GB', {
      timeZone: DISPLAY_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
    }).format(tunisInstant(day, minutesOf('05:45')));
    expect(shown).toBe('05:45');
  });
});
