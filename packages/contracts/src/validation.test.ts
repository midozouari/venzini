import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  displayDay,
  ERRORS,
  fieldLabel,
  fieldPath,
  formatMessage,
  LocalDate,
  toValidationFailure,
  UpdateTripRequest,
} from './index';

/** The Zod error a schema raises for a value. */
function zodError(schema: z.ZodType, value: unknown): z.ZodError {
  const result = schema.safeParse(value);
  if (result.success) throw new Error('the value was valid');
  return result.error;
}

describe('toValidationFailure (SRS 14.2 ERR-VAL-01/02, SDD 5.6.1)', () => {
  const Body = z.strictObject({
    full_name: z.string().min(1),
    capacity_l: z.number().int().positive(),
    stock: z.array(z.strictObject({ fuel_type_id: z.string(), stock_l: z.number().min(0) })),
  });
  const valid = {
    full_name: 'T-01',
    capacity_l: 30000,
    stock: [{ fuel_type_id: 'P95', stock_l: 1 }],
  };

  it('a missing value is ERR-VAL-01 with the field', () => {
    const { full_name: _, ...rest } = valid;
    expect(toValidationFailure(zodError(Body, rest))).toEqual({
      code: 'ERR-VAL-01',
      params: { field: 'Full name' },
      field: 'full_name',
    });
  });

  it('an empty text is a missing value too', () => {
    expect(toValidationFailure(zodError(Body, { ...valid, full_name: '' }))).toMatchObject({
      code: 'ERR-VAL-01',
      field: 'full_name',
    });
  });

  it('a broken rule is ERR-VAL-02 with the rule text', () => {
    const failure = toValidationFailure(zodError(Body, { ...valid, capacity_l: -5 }));
    expect(failure).toMatchObject({ code: 'ERR-VAL-02', field: 'capacity_l' });
    expect(failure.params.field).toBe('Capacity');
    expect(failure.params.rule).toBeTruthy();
  });

  it('a nested field is named by its path', () => {
    const body = { ...valid, stock: [valid.stock[0], { fuel_type_id: 'DIESEL', stock_l: -1 }] };
    expect(toValidationFailure(zodError(Body, body))).toMatchObject({
      code: 'ERR-VAL-02',
      field: 'stock[1].stock_l',
      params: { field: 'Stock' },
    });
  });

  it('an extra field is ERR-VAL-02 "this field is not allowed"', () => {
    expect(toValidationFailure(zodError(Body, { ...valid, color: 'red' }))).toEqual({
      code: 'ERR-VAL-02',
      params: { field: 'Color', rule: 'this field is not allowed' },
      field: 'color',
    });
  });

  it('a body that is not an object names no field', () => {
    const failure = toValidationFailure(zodError(Body, 'text'));
    expect(failure.code).toBe('ERR-VAL-02');
    expect(failure.field).toBeUndefined();
    expect(failure.params.field).toBe('Request');
  });

  // QA-P4-03: only a body with another "cancel" gets the union's own sentence.
  it.each([['text'], [42], [[]]])(
    'API-08: the body %j is no object, not a wrong cancel',
    (body) => {
      const { code, params, field } = toValidationFailure(zodError(UpdateTripRequest, body));
      expect([code, params.field, field]).toEqual(['ERR-VAL-02', 'Request', undefined]);
      expect(params.rule).not.toBe('must be true to cancel the trip');
      expect(params.rule).toMatch(/expected object/);
    },
  );

  it('builds the SRS message with formatMessage', () => {
    const failure = toValidationFailure(zodError(Body, { ...valid, full_name: '' }));
    expect(formatMessage(failure.code, failure.params)).toBe('Full name is required.');
  });
});

describe('field labels and paths', () => {
  it.each([
    ['stock_l', 'Stock'],
    ['fuel_type_id', 'Fuel type ID'],
    ['full_name', 'Full name'],
    ['login', 'Login'],
  ])('%s -> %s', (key, label) => {
    expect(fieldLabel(key)).toBe(label);
  });

  it('joins a path with dots and [index]', () => {
    expect(fieldPath(['stock', 2, 'stock_l'])).toBe('stock[2].stock_l');
    expect(fieldPath([])).toBe('');
  });
});

describe('ERR-SYS-01 variants (P1-T4)', () => {
  it('keeps the SRS plan-edit wording as the default', () => {
    expect(formatMessage('ERR-SYS-01')).toBe(
      "The change couldn't be calculated and was undone. Please try again.",
    );
  });

  it('uses the generic text for unexpected crashes', () => {
    expect(formatMessage('ERR-SYS-01', {}, 'unexpected')).toBe(
      'Something went wrong on our side. Please try again.',
    );
  });

  it('every catalogue entry has an SRS 14.2 log level', () => {
    for (const [code, entry] of Object.entries(ERRORS)) {
      expect(['info', 'warn', 'error', 'fatal'], code).toContain(entry.level);
    }
    expect(ERRORS['ERR-SYS-02'].level).toBe('fatal');
    expect(ERRORS['ERR-SYS-04'].level).toBe('fatal');
  });
});

describe('LocalDate (SDD 5.3.2): YYYY-MM-DD and a real calendar day', () => {
  it.each(['2026-11-03', '2026-11-30', '2026-12-31', '2026-01-01', '2028-02-29', '2000-02-29'])(
    'accepts %s',
    (day) => {
      expect(LocalDate.safeParse(day).success).toBe(true);
    },
  );

  it.each([
    '2026-11-31',
    '2026-02-29',
    '1900-02-29',
    '2026-04-31',
    '2026-13-01',
    '2026-00-10',
    '2026-11-00',
    '2026-11-3',
    '0000-01-01',
    '03/11/2026',
    '2026-11-03T00:00',
    'tomorrow',
  ])('refuses %j as ERR-VAL-02 naming the field', (day) => {
    expect(toValidationFailure(zodError(z.object({ day: LocalDate }), { day }))).toEqual({
      code: 'ERR-VAL-02',
      params: { field: 'Day', rule: 'must be a date (YYYY-MM-DD)' },
      field: 'day',
    });
  });
});

describe('displayDay (NFR-31: the day in messages, e.g. ERR-VAL-04)', () => {
  it.each([
    ['2026-11-03', '03 Nov 2026'],
    ['2026-01-15', '15 Jan 2026'],
    ['2026-12-31', '31 Dec 2026'],
  ])('%s → %s', (day, shown) => {
    expect(displayDay(day)).toBe(shown);
  });
});
