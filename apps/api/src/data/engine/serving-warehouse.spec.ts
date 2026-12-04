// BR-17 serving warehouse: equivalence partitioning (closest, tie, unreachable) and boundary values on
// the tie (equal km → lower ID; 0.01 km shorter wins).
import { describe, expect, it } from 'vitest';
import { servingWarehouses } from './serving-warehouse';

const row = (from: string, to: string, km: number) => ({
  from_point_id: from,
  to_point_id: to,
  km,
  minutes: 1,
});

describe('servingWarehouses (BR-17)', () => {
  it('takes the closest warehouse by road km', () => {
    const map = servingWarehouses(
      [row('WH-A', 'ST1', 12.5), row('WH-B', 'ST1', 9.1), row('ST2', 'ST1', 1)],
      ['WH-A', 'WH-B'],
      ['ST1'],
    );
    expect(map.get('ST1')).toBe('WH-B');
  });

  it('breaks an exact tie by the lower warehouse ID, whatever the row order', () => {
    const rows = [row('WH-B', 'ST1', 10), row('WH-A', 'ST1', 10)];
    expect(servingWarehouses(rows, ['WH-A', 'WH-B'], ['ST1']).get('ST1')).toBe('WH-A');
    expect(servingWarehouses([...rows].reverse(), ['WH-A', 'WH-B'], ['ST1']).get('ST1')).toBe(
      'WH-A',
    );
  });

  it('0.01 km shorter wins over a lower ID', () => {
    const rows = [row('WH-A', 'ST1', 10), row('WH-B', 'ST1', 9.99)];
    expect(servingWarehouses(rows, ['WH-A', 'WH-B'], ['ST1']).get('ST1')).toBe('WH-B');
  });

  it('gives null to a station that no warehouse reaches, and ignores non-warehouse rows', () => {
    const map = servingWarehouses([row('ST2', 'ST1', 3)], ['WH-A'], ['ST1', 'ST3']);
    expect(map).toEqual(
      new Map([
        ['ST1', null],
        ['ST3', null],
      ]),
    );
  });
});
