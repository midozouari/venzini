// P7 Build 1: the sentences of edits, risks and limits (ALG-08; FR-64, FR-75, FR-80), word for word.
import { formatMessage, TEMPLATES } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import type { EditRisk } from '../edit/engine/edit-analyzer';
import { editRiskReason, editSummary, type RiskCause, whyNotOptimal } from './edit-reasons';

const fuelName = (id: string) => ({ P95: 'Petrol 95', DIESEL: 'Diesel' })[id] ?? id;
// The engine's risks are what the sentences expect: a changed engine does not compile here.
const say = (risk: Omit<EditRisk, 'severity' | 'affected'>) =>
  editRiskReason(risk as EditRisk satisfies RiskCause, fuelName);

describe('editRiskReason: one sentence per risk (FR-64)', () => {
  const trip = { tankerId: 'T-02', tripNo: 1 };
  const rise = (type: 'RISK-05' | 'RISK-06' | 'RISK-07', increase: number, pct: number) => ({
    type,
    increase,
    pct,
  });

  it.each([
    [
      {
        type: 'RISK-01',
        trip,
        over: 'capacity',
        loadL: 38_000,
        capacityL: 34_000,
        excess: [
          ['DIESEL', 1000],
          ['P95', 3000],
        ],
      },
      'Tanker T-02 is overloaded: 38,000 L on a 34,000 L tanker. Remove 4,000 L before approving.',
    ],
    [
      {
        type: 'RISK-01',
        trip,
        over: 'compartments',
        loadL: 12_000,
        capacityL: 12_000,
        excess: [['P95', 1000]],
      },
      'Tanker T-02 is overloaded: its load does not fit its compartments. Remove 1,000 L of Petrol 95 before approving.',
    ],
    [
      { type: 'RISK-02', stationId: 'ST006', fuelTypeId: 'DIESEL', lateMin: 45 },
      'ST006 may run out of Diesel 45 min before the tanker arrives.',
    ],
    [
      { type: 'RISK-03', stationId: 'ST006', arrivalMin: 1145, openMin: 360, closeMin: 1080 },
      'ST006 would be reached at 19:05, outside its 06:00–18:00 window.',
    ],
    [
      { type: 'RISK-03', stationId: 'ST006', arrivalMin: 1460, openMin: 360, closeMin: 1080 },
      'ST006 would be reached at 00:20 the next day, outside its 06:00–18:00 window.',
    ],
    [
      { type: 'RISK-04', stationId: 'ST014', lateMin: 105 },
      'This change makes ST014 arrive 105 min later than planned.',
    ],
    [rise('RISK-05', 2860, 4.7), 'This change adds 28.6 km (+4.7%) of distance to the plan.'],
    [rise('RISK-05', 4, 0), 'This change adds 0.04 km (less than 0.1%) of distance to the plan.'],
    [rise('RISK-06', 1071, 71.9), 'This change adds 1,071 min (+71.9%) of time to the plan.'],
    [rise('RISK-07', 2425, 6.2), 'This change adds $24.25 (+6.2%) of cost to the plan.'],
  ] as [Parameters<typeof say>[0], string][])('%j', (risk, text) => {
    expect(say(risk)).toBe(text);
  });
});

describe('editSummary (FR-80)', () => {
  const at = { stationId: 'ST014', tankerId: 'T-02', position: 3 };
  it.each([
    [{ kind: 'reorder', ...at }, 'Moved ST014 to stop 3 on tanker T-02.'],
    [{ kind: 'move', ...at }, 'Moved ST014 to tanker T-02, stop 3.'],
    [
      { kind: 'quantity', stationId: 'ST014', fuel: 'Petrol 95', litres: 7001 },
      'Set ST014 Petrol 95 to 7,001 L.',
    ],
  ] as [Parameters<typeof editSummary>[0], string][])('%j', (edit, text) => {
    expect(editSummary(edit)).toBe(text);
  });
});

describe('whyNotOptimal (FR-64): only when it is true', () => {
  it('names the dollars and the km', () => {
    expect(whyNotOptimal(2425, 2860)).toBe(
      'The recommended plan was $24.25 cheaper and 28.6 km shorter.',
    );
  });

  it.each([
    ['the edited plan is cheaper', -1, 100],
    ['the same cost', 0, 100],
    ['not shorter', 100, 0],
    ['an unknown cost', null, 100],
  ])('says nothing: %s', (_, cents, km) => {
    expect(whyNotOptimal(cents, km)).toBeNull();
  });
});

describe('the other new texts of tpl-1.5.0 and the error catalogue', () => {
  it('has the fixed sentences of a rejection and of quantities set to 0', () => {
    expect(TEMPLATES['TPL-UNS-02']).toBe('Not dispatched: the manager rejected this delivery.');
    expect(TEMPLATES['TPL-UNS-ZERO']).toBe('the manager set its quantity to 0');
  });

  it('has the second texts of the errors', () => {
    expect(formatMessage('ERR-PLAN-03', { tanker: 'T-02' }, 'second_trip')).toBe(
      "This change can't be made: the second trip of tanker T-02 would return after 22:00.",
    );
    expect(formatMessage('ERR-PLAN-03', { constraint: 'no tankers' }, 'rejection')).toBe(
      'The delivery was not rejected: no plan can be made without it (no tankers).',
    );
    expect(formatMessage('ERR-PLAN-03', {}, 'no_inputs')).toBe(
      "This plan can't be edited. Make a new plan first.",
    );
    expect(
      formatMessage(
        'ERR-PLAN-04',
        { tanker: 'T-02', excess: '1,000 L of Petrol 95' },
        'compartments',
      ),
    ).toBe(
      'Tanker T-02 is overloaded: its load does not fit its compartments. Remove 1,000 L of Petrol 95 before approving.',
    );
    expect(formatMessage('ERR-VAL-04', {}, 'nothing_to_decide')).toBe(
      'This plan has no delivery to decide.',
    );
  });
});
