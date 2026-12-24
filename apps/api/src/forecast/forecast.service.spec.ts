// P5-T4 the API-10 reference date (boundary values): latest, latest + 1 day, latest − 364, latest − 365.
import { describe, expect, it } from 'vitest';
import { VenziniError } from '../core/errors/venzini-error';
import { referenceDate } from './forecast.service';

const LATEST = '2026-11-02';

function refusal(asked: string): VenziniError {
  try {
    referenceDate(asked, LATEST);
  } catch (error) {
    return error as VenziniError;
  }
  throw new Error('no refusal');
}

describe('referenceDate', () => {
  it('defaults to the latest sales date; null when there are no sales', () => {
    expect(referenceDate(undefined, LATEST)).toBe(LATEST);
    expect(referenceDate(undefined, null)).toBeNull();
  });

  it('accepts the latest date and 364 days before it', () => {
    expect(referenceDate(LATEST, LATEST)).toBe(LATEST);
    expect(referenceDate('2025-11-03', LATEST)).toBe('2025-11-03');
  });

  it('refuses a day after the latest date, and 365 days before it (400 ERR-VAL-02)', () => {
    expect(refusal('2026-11-03')).toMatchObject({
      code: 'ERR-VAL-02',
      field: 'ref_date',
      params: { field: 'Reference date', rule: "can't be after 02 Nov 2026" },
    });
    expect(refusal('2025-11-02')).toMatchObject({
      code: 'ERR-VAL-02',
      field: 'ref_date',
      params: { field: 'Reference date', rule: "can't be before 03 Nov 2025" },
    });
  });
});
