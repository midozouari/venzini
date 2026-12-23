// P5-T4 API-19 sums (FR-85, D-17): totals, band, uncertain share, groups and the null group.
import { describe, expect, it } from 'vitest';
import { totalsGroup, totalsGroups, type TotalsMember } from './forecast-totals';

const member = (
  stationId: string,
  servingWarehouseId: string | null,
  overallConfidence: number,
  litres: number,
): TotalsMember => ({
  stationId,
  servingWarehouseId,
  overallConfidence,
  daily: [
    { date: '2026-11-03', litres, band_low: litres - 100, band_high: litres + 100 },
    { date: '2026-11-04', litres: 0, band_low: 0, band_high: 0 },
  ],
});

describe('totalsGroup', () => {
  it('sums litres, lows and highs; uncertain share = uncertain litres ÷ total × 100, one decimal', () => {
    // 69% is uncertain, 70% is not (BR-27): 1000 of 3000 litres → 33.3%.
    const g = totalsGroup('WH-NOR', [
      member('A', 'WH-NOR', 69, 1000),
      member('B', 'WH-NOR', 70, 2000),
    ]);
    expect(g).toEqual({
      warehouse_id: 'WH-NOR',
      days: [
        {
          date: '2026-11-03',
          total_l: 3000,
          band_low: 2800,
          band_high: 3200,
          uncertain_share_pct: 33.3,
        },
        { date: '2026-11-04', total_l: 0, band_low: 0, band_high: 0, uncertain_share_pct: 0 },
      ],
    });
  });
});

describe('totalsGroups', () => {
  const members = [
    member('A', 'WH-SUD', 80, 100),
    member('B', 'WH-NOR', 80, 200),
    member('C', null, 80, 400),
    member('D', 'WH-NOR', 50, 800),
  ];
  const totalOn = (groups: ReturnType<typeof totalsGroups>) =>
    groups.reduce((s, g) => s + g.days[0]!.total_l, 0);

  it('network: one null group with every station', () => {
    const groups = totalsGroups({ level: 'network', stationLevel: true }, members);
    expect(groups.map((g) => [g.warehouse_id, g.days[0]!.total_l])).toEqual([[null, 1500]]);
  });

  it('warehouse, manager: one group per warehouse in ID order, then the null group; they add up', () => {
    const groups = totalsGroups({ level: 'warehouse', stationLevel: true }, members);
    expect(groups.map((g) => [g.warehouse_id, g.days[0]!.total_l])).toEqual([
      ['WH-NOR', 1000],
      ['WH-SUD', 100],
      [null, 400],
    ]);
    expect(totalOn(groups)).toBe(1500);
  });

  it('warehouse, dispatcher: no null group (D-17)', () => {
    const groups = totalsGroups({ level: 'warehouse', stationLevel: false }, members);
    expect(groups.map((g) => g.warehouse_id)).toEqual(['WH-NOR', 'WH-SUD']);
  });

  it('one warehouse: only its group, never the null group', () => {
    const groups = totalsGroups(
      { level: 'warehouse', warehouse: 'WH-NOR', stationLevel: true },
      members,
    );
    expect(groups.map((g) => g.warehouse_id)).toEqual(['WH-NOR']);
  });

  it('no forecast: no group', () => {
    expect(totalsGroups({ level: 'network', stationLevel: true }, [])).toEqual([]);
  });
});
