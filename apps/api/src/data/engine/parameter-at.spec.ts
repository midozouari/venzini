// TBL-26: the parameter value in force at a time is the latest valid_from <= that time.
import { describe, expect, it } from 'vitest';
import { parameterAt, type ParameterRow } from './parameter-at';

const row = (key: string, validFrom: string, value: number): ParameterRow => ({
  key,
  valid_from: new Date(validFrom),
  value,
  unit: 'USD/L',
});

const rows = [
  row('fuel_price_usd_per_l', '2026-06-01T00:00:00Z', 1.95),
  row('fuel_price_usd_per_l', '2026-01-01T00:00:00Z', 1.9),
  row('fuel_price_usd_per_l', '2026-12-01T00:00:00Z', 2.05),
  row('unloading_base_min', '2026-01-01T00:00:00Z', 15),
];
const price = (at: string) => parameterAt(rows, 'fuel_price_usd_per_l', new Date(at));

describe('parameterAt (TBL-26)', () => {
  it('takes the latest value that started at or before the time, whatever the row order', () => {
    expect(price('2026-11-03T08:00:00Z')).toEqual({
      key: 'fuel_price_usd_per_l',
      available: true,
      value: 1.95,
      unit: 'USD/L',
      valid_from: '2026-06-01T00:00:00.000Z',
    });
  });

  it('uses a value from the exact instant it becomes valid, not one millisecond earlier', () => {
    expect(price('2026-12-01T00:00:00Z')).toMatchObject({ value: 2.05 });
    expect(price('2026-11-30T23:59:59.999Z')).toMatchObject({ value: 1.95 });
  });

  it('gives "not available" before the first value and for an unknown key', () => {
    expect(price('2025-12-31T23:59:59Z')).toEqual({
      key: 'fuel_price_usd_per_l',
      available: false,
    });
    expect(parameterAt(rows, 'no_such_key', new Date('2026-11-03T00:00:00Z'))).toEqual({
      key: 'no_such_key',
      available: false,
    });
    expect(parameterAt([], 'fuel_price_usd_per_l', new Date())).toMatchObject({ available: false });
  });

  it('never mixes keys', () => {
    expect(parameterAt(rows, 'unloading_base_min', new Date('2026-12-02T00:00:00Z'))).toMatchObject(
      {
        value: 15,
      },
    );
  });
});
