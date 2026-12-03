// IF-DIST answer from stored rows: a missing pair leaves the station out with ERR-DATA-02 (SDD 5.6.6).
import { DistanceMatrix } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import type { DistanceEntryRow } from '@venzini/contracts';
import { selectMatrix } from './select-matrix';

const full = (ids: string[]): DistanceEntryRow[] =>
  ids.flatMap((a, i) =>
    ids
      .filter((b) => b !== a)
      .map((b, j) => ({ from_point_id: a, to_point_id: b, km: 1 + i + j, minutes: 2 + i + j })),
  );

describe('selectMatrix', () => {
  it('gives every ordered pair of the requested points and nothing else', () => {
    const m = selectMatrix(full(['WH-A', 'ST1', 'ST2', 'ST3']), ['ST2', 'WH-A', 'ST1']);
    expect(DistanceMatrix.parse(m)).toEqual(m);
    expect(m.points).toEqual(['ST1', 'ST2', 'WH-A']);
    expect(m.pairs).toHaveLength(6);
    expect(m.missing).toEqual([]);
  });

  it('leaves out only the station without distances, not every station paired with it', () => {
    const rows = full(['WH-A', 'ST1', 'ST2', 'ST3']).filter(
      (r) => r.from_point_id !== 'ST3' && r.to_point_id !== 'ST3',
    );
    const m = selectMatrix(rows, ['WH-A', 'ST1', 'ST2', 'ST3']);
    expect(m.missing).toEqual([{ point_id: 'ST3', code: 'ERR-DATA-02' }]);
    expect(m.pairs).toHaveLength(6);
    expect(m.pairs.some((p) => p.from === 'ST3' || p.to === 'ST3')).toBe(false);
  });

  it('leaves out one of the two points of a single missing pair (lower ID first on a tie)', () => {
    const rows = full(['ST1', 'ST2', 'ST3']).filter(
      (r) => !(r.from_point_id === 'ST1' && r.to_point_id === 'ST2'),
    );
    const m = selectMatrix(rows, ['ST1', 'ST2', 'ST3']);
    expect(m.missing).toEqual([{ point_id: 'ST1', code: 'ERR-DATA-02' }]);
    expect(m.pairs.map((p) => `${p.from}>${p.to}`)).toEqual(['ST2>ST3', 'ST3>ST2']);
  });

  it('lists an unknown point as missing instead of failing', () => {
    const m = selectMatrix(full(['ST1', 'ST2']), ['ST1', 'ST2', 'ST999']);
    expect(m.missing).toEqual([{ point_id: 'ST999', code: 'ERR-DATA-02' }]);
    expect(m.pairs).toHaveLength(2);
  });

  it('answers a single point or none with no pairs', () => {
    expect(selectMatrix(full(['ST1', 'ST2']), ['ST1'])).toEqual({
      points: ['ST1'],
      pairs: [],
      missing: [],
    });
    expect(selectMatrix([], [])).toEqual({ points: [], pairs: [], missing: [] });
  });
});
