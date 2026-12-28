// Moved with the function from the API's risk-reasons.spec.ts (P8-T1).
import { describe, expect, it } from 'vitest';
import { dataUnavailableReason } from './index';

describe('dataUnavailableReason: the words of API-09 (ERR-DATA-01)', () => {
  const level = (fuel: string) => ({ fuel, what: 'tank_level' as const });
  const forecast = (fuel: string) => ({ fuel, what: 'forecast' as const });

  it.each([
    [[level('Petrol 95'), level('Diesel')], 'No tank level'],
    [[level('Diesel')], 'No Diesel tank level'],
    [[forecast('Petrol 95'), forecast('Diesel')], 'No forecast'],
    [[level('Diesel'), forecast('Petrol 95')], 'No Diesel tank level; no Petrol 95 forecast'],
  ])('%j', (missing, reason) => {
    expect(dataUnavailableReason(missing, 2)).toBe(reason);
  });

  it('names both fuels when a third tank is fine', () => {
    expect(dataUnavailableReason([level('Petrol 95'), level('Diesel')], 3)).toBe(
      'No Petrol 95 and Diesel tank level',
    );
  });
});
