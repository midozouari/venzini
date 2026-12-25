// P5-T6 the TPL-RISK-H sentences (boundary values), moved with highRiskReason to MOD-EXPL in P6-T0.
import { TEMPLATES } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { dataUnavailableReason, highRiskReason, stopReason } from './risk-reasons';

const words = (s: string) => s.split(/\s+/).length;

describe('highRiskReason: TPL-RISK-H always true, under 25 words', () => {
  it.each([
    [0, 0, 'ST014 is high risk: the Diesel tank is empty.'],
    [-5, 0, 'ST014 is high risk: the Diesel tank is empty.'],
    [
      1,
      0.04,
      'ST014 is high risk: current Diesel stock covers less than 1 hour of forecast demand.',
    ],
    [
      40,
      0.999,
      'ST014 is high risk: current Diesel stock covers less than 1 hour of forecast demand.',
    ],
    [50, 1, 'ST014 is high risk: current Diesel stock covers 1 hour of forecast demand.'],
    [90, 1.99, 'ST014 is high risk: current Diesel stock covers 1 hour of forecast demand.'],
    [100, 2, 'ST014 is high risk: current Diesel stock covers 2 hours of forecast demand.'],
    [423, 14.44, 'ST014 is high risk: current Diesel stock covers 14 hours of forecast demand.'],
    [999, 23.98, 'ST014 is high risk: current Diesel stock covers 23 hours of forecast demand.'],
  ])('level %s L, %s h', (level, hours, sentence) => {
    const text = highRiskReason('ST014', 'Diesel', level, hours);
    expect(text).toBe(sentence);
    expect(words(text)).toBeLessThan(25);
  });

  it('the longest fuel name keeps every high-risk template under 25 words', () => {
    for (const id of ['TPL-RISK-H', 'TPL-RISK-H1', 'TPL-RISK-H0', 'TPL-RISK-HE'] as const) {
      const text = TEMPLATES[id]
        .replace('{station}', 'ST014')
        .replace('{fuel}', 'Petrol 95')
        .replace('{hours}', '23');
      expect(words(text), id).toBeLessThan(25);
    }
  });
});

describe('stopReason: FR-27 for every risk level', () => {
  const stop = { stationId: 'ST002', fuelName: 'Diesel', levelL: 900 };

  it.each([
    ['high', 14.4, 'ST002 is high risk: current Diesel stock covers 14 hours of forecast demand.'],
    ['high', 1.9, 'ST002 is high risk: current Diesel stock covers 1 hour of forecast demand.'],
    [
      'high',
      0.9,
      'ST002 is high risk: current Diesel stock covers less than 1 hour of forecast demand.',
    ],
    [
      'medium',
      24,
      'ST002 is medium risk: current Diesel stock covers 24 hours of forecast demand.',
    ],
    [
      'medium',
      49.99,
      'ST002 is medium risk: current Diesel stock covers 49 hours of forecast demand.',
    ],
    [
      'medium',
      72,
      'ST002 is medium risk: current Diesel stock covers 72 hours of forecast demand.',
    ],
    ['low', 72.01, 'ST002 is low risk: current Diesel stock lasts more than 3 days.'],
    ['low', null, 'ST002 is low risk: current Diesel stock lasts more than 3 days.'],
  ] as const)('%s, %s h', (riskLevel, hours, sentence) => {
    expect(stopReason({ ...stop, riskLevel, hours })).toBe(sentence);
    expect(words(sentence)).toBeLessThan(25);
  });

  it('an empty tank', () => {
    expect(stopReason({ ...stop, riskLevel: 'high', hours: 0, levelL: 0 })).toBe(
      'ST002 is high risk: the Diesel tank is empty.',
    );
  });

  it.each([
    ['high', 14.4, 'ST002 is high risk: 14 hours to stockout.'],
    ['high', 1.9, 'ST002 is high risk: 1 hour to stockout.'],
    ['high', 0, 'ST002 is high risk: less than 1 hour to stockout.'],
    ['medium', 49.99, 'ST002 is medium risk: 49 hours to stockout.'],
    ['low', 90.5, 'ST002 is low risk: 90 hours to stockout.'],
    ['low', null, 'ST002 is low risk: more than 7 days to stockout.'],
  ] as const)(
    'a detail is missing: only the risk level and the time (%s, %s h)',
    (riskLevel, hours, sentence) => {
      expect(stopReason({ ...stop, fuelName: null, riskLevel, hours })).toBe(sentence);
      expect(stopReason({ ...stop, levelL: null, riskLevel, hours })).toBe(sentence);
    },
  );

  it('never fills hours it does not have: no "0 hours" for a medium risk without a time', () => {
    expect(stopReason({ ...stop, riskLevel: 'medium', hours: null })).toBe(
      'ST002 is medium risk: more than 7 days to stockout.',
    );
  });
});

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
