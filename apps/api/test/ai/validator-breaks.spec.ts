// P7 Build 1 (CQ-P6-02): splitting the PlanValidator changed none of its answers. The fingerprint was made by
// the validator as it was before the split, on 6,000 plans broken at random, every rule among them. It must
// change only when a rule is changed on purpose.
import { expect, it } from 'vitest';
import { HardRulePlanValidator } from '../../src/routing/engine/validator/plan-validator';
import { answersOnBreaks } from './random-breaks';

it('gives the answers of the validator before the split on 6,000 randomly broken plans', () => {
  const validator = new HardRulePlanValidator();
  const { fingerprint, valid, rules } = answersOnBreaks((p, r) => validator.check(p, r));
  expect({ valid, rules }).toEqual({
    valid: 1712,
    rules: {
      'AC-16': 1032,
      'BR-04': 20,
      'BR-05': 1012,
      'BR-06': 30,
      'BR-07': 136,
      'BR-08': 65,
      'BR-17': 218,
      'BR-18': 87,
      'BR-23': 152,
      'BR-24': 78,
      'BR-25': 1382,
      'BR-31': 1608,
      'FR-35': 230,
      'FR-38': 37,
      'FR-78': 1302,
      'TPL-FB-01': 125,
      COMPLETE: 905,
      QTY: 901,
    },
  });
  expect(fingerprint).toBe('0ba32f04a9426e76');
}, 300_000); // about 10 s, more with coverage and on CI
