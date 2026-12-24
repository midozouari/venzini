// P5-T6 the TPL-RISK-H sentences (boundary values), moved with highRiskReason to MOD-EXPL in P6-T0.
import { TEMPLATES } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { highRiskReason } from './risk-reasons';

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
