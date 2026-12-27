// P7 Build 4b: the label, the cost difference and the highest risk of an entry of the history (UI-07, FR-73).
import { describe, expect, it } from 'vitest';
import { type HistoryRow, planLabel, toListItem } from './history';

const row = (over: Partial<HistoryRow> = {}): HistoryRow => ({
  entry_id: 'e-1',
  decided_at: new Date('2026-11-02T07:00:00Z'),
  user_id: 'u-1',
  manager_name: 'Sara M.',
  scope: 'action',
  decision: 'approved',
  station_id: 'ST001',
  was_edited: true,
  risks_shown: [],
  cost_optimal: 395.35,
  cost_final: 412.35,
  cost_diff_pct: 4.3,
  ...over,
});
const risk = (severity: 'low' | 'medium' | 'high') => ({
  type: 'RISK-04',
  severity,
  reason: 'Late.',
});

describe('planLabel (UI-07)', () => {
  it.each([
    ['approved', false, 'as recommended'],
    ['approved', true, 'modified'],
    ['rejected', false, 'not dispatched'],
    ['rejected', true, 'not dispatched'],
  ] as const)('%s, edited %s → %s', (decision, was_edited, label) => {
    expect(planLabel({ decision, was_edited })).toBe(label);
  });
});

describe('toListItem', () => {
  it.each([
    ['more', {}, 17],
    ['less, in whole cents', { cost_optimal: 0.3, cost_final: 0.1 }, -0.2],
    ['the same', { cost_final: 395.35 }, 0],
    ['a rejection', { decision: 'rejected' as const }, null],
    ['an unknown optimal cost', { cost_optimal: null }, null],
    ['an unknown final cost', { cost_final: null }, null],
  ])('the cost difference: %s', (_, over, usd) => {
    expect(toListItem(row(over)).cost_diff_usd).toBe(usd);
  });

  it.each([
    [[], 0, null],
    [['low'], 1, 'low'],
    [['low', 'medium', 'low'], 3, 'medium'],
    [['medium', 'high', 'low'], 3, 'high'],
  ] as const)('the risks %j: how many, and the highest', (severities, risk_count, max_severity) => {
    expect(toListItem(row({ risks_shown: severities.map(risk) }))).toMatchObject({
      risk_count,
      max_severity,
    });
  });
});
