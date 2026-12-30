// P6-T5 the sentences of a plan: every unserved cause (FR-38), another warehouse (FR-34), missing cost.
import { fillTemplate, formatMessage } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import type { UnservedCode, UnservedReason } from '../routing/engine/routing-types';
import {
  costNote,
  dayRefusal,
  fixedRefusalText,
  missingDataText,
  missingForPlan,
  notDispatchedReason,
  tankRefusal,
  unservedReason,
  warehouseFallbackReason,
} from './plan-reasons';

const warehouseId = 'WH-RIV';

/** One row per engine code (a new code does not compile until it has its text here). */
const CAUSES: Record<UnservedCode, [UnservedReason, string][]> = {
  no_distance: [[{ code: 'no_distance' }, 'no road distance is known for this station']],
  no_stock: [
    [{ code: 'no_stock', warehouseId }, 'no Petrol 95 stock left at WH-RIV'],
    [{ code: 'no_stock', warehouseId: null }, 'no Petrol 95 stock left at any warehouse'],
  ],
  set_to_zero: [[{ code: 'set_to_zero' }, 'the manager set its quantity to 0']],
  short_stock: [[{ code: 'short_stock' }, 'no warehouse has all of it left']],
  no_pair: [[{ code: 'no_pair', warehouseId }, 'no tanker with a driver is available at WH-RIV']],
  capacity: [
    [
      { code: 'capacity', warehouseId, needL: 11_700, maxFreeL: 11_500 },
      'the delivery needs 11,700 L, but the tankers of WH-RIV have at most 11,500 L left',
    ],
    [
      { code: 'capacity', warehouseId, needL: 40_000, maxFreeL: 0 },
      'the delivery needs 40,000 L, but the tankers of WH-RIV have at most 0 L left',
    ],
  ],
  compartments: [
    [
      { code: 'compartments', warehouseId },
      'the delivery does not fit the tanker compartments left at WH-RIV',
    ],
  ],
  window: [
    [
      { code: 'window', warehouseId },
      'no tanker of WH-RIV can add it and keep every delivery on time',
    ],
  ],
  depot_close: [
    [
      { code: 'depot_close', warehouseId },
      'no tanker of WH-RIV can add it and be back by the depot closing time',
    ],
  ],
};

describe('unservedReason: one fixed text per cause (FR-38)', () => {
  it.each(Object.values(CAUSES).flat())('%j', (cause, reason) => {
    expect(unservedReason(cause, 'Petrol 95')).toBe(reason);
    // As the web shows it: the sentence before "It moves up" stays under 25 words (SDD 5.9.8).
    const sentence = fillTemplate('TPL-UNS-01', { station: 'ST006', reason });
    expect(sentence.split('. ')[0]!.split(/\s+/).length).toBeLessThan(25);
  });
});

describe('warehouseFallbackReason (FR-34, TPL-FB-01)', () => {
  it('names the station, the fuel and both warehouses', () => {
    expect(
      warehouseFallbackReason(
        {
          station_id: 'ST007',
          fuel_type_id: 'P95',
          warehouse_id: 'WH-RIV',
          nearest_warehouse_id: 'WH-NOR',
        },
        'Petrol 95',
      ),
    ).toBe('ST007 gets Petrol 95 from WH-RIV today: WH-NOR has none left.');
  });
});

describe('costNote (ERR-DATA-03)', () => {
  it.each([
    [[], null],
    [[{ what: 'fuel_price' }], 'Route cost not available: missing fuel price.'],
    [
      [{ what: 'consumption', tanker_id: 'T-03' }],
      'Route cost not available: missing consumption of tanker T-03.',
    ],
    [
      [
        { what: 'fuel_price' },
        { what: 'consumption', tanker_id: 'T-01' },
        { what: 'consumption', tanker_id: 'T-03' },
      ],
      'Route cost not available: missing fuel price, consumption of tanker T-01 and consumption of tanker T-03.',
    ],
  ] as [Parameters<typeof costNote>[0], string | null][])('%j', (missing, note) => {
    expect(costNote(missing)).toBe(note);
  });
});

describe('missingForPlan: the {missing} of ERR-PLAN-01 (FR-39)', () => {
  it.each([
    [['tankers'], 'no tankers'],
    [['drivers'], 'no drivers'],
    [['tankers', 'drivers'], 'no tankers and no drivers'],
    [['pairs'], 'no warehouse with both a tanker and a driver'],
    [['stock'], 'no fuel stock at any warehouse'],
    [['pair_and_stock'], 'no warehouse with a tanker, a driver and fuel stock'],
  ] as const)('%s: %s', (missing, text) => {
    expect(missingForPlan(missing, ['Petrol 95', 'Diesel'], ['WH-NOR', 'WH-RIV'])).toBe(text);
  });

  it('names the fuel when only one is needed, and the warehouse when there is only one', () => {
    expect(missingForPlan(['stock'], ['Diesel'], ['WH-RIV'])).toBe('no Diesel stock at WH-RIV');
    expect(missingForPlan(['stock'], ['Diesel'], ['WH-NOR', 'WH-RIV'])).toBe(
      'no Diesel stock at any warehouse',
    );
  });
});

describe('missingDataText: the {missing} of ERR-PLAN-01 on a database without data', () => {
  it.each([
    [['unloading times'], 'no unloading times'],
    [['drivers', 'unloading times'], 'no drivers or unloading times'],
    [
      ['stations', 'warehouses', 'tankers', 'drivers', 'sales history', 'unloading times'],
      'no stations, warehouses, tankers, drivers, sales history or unloading times',
    ],
  ] as const)('%s: %s, in under 25 words (NFR-09)', (missing, text) => {
    expect(missingDataText(missing)).toBe(text);
    const message = formatMessage('ERR-PLAN-01', { missing: text, day: '03 Nov 2026' });
    expect(message.split(/\s+/).length).toBeLessThan(25);
  });
});

describe('dayRefusal: the {constraint} of ERR-PLAN-03 for a day that is over', () => {
  it('names the days a plan can be made for, in under 25 words with either sentence (NFR-09)', () => {
    const constraint = dayRefusal('2026-11-04', '2026-11-10');
    expect(constraint).toBe('new plans only cover 04 Nov 2026 to 10 Nov 2026');
    for (const variant of [undefined, 'rejection'] as const) {
      const message = formatMessage('ERR-PLAN-03', { constraint }, variant);
      expect(message.split(/\s+/).length).toBeLessThan(25);
    }
  });
});

describe('litres set by the manager (P7, FR-59, ERR-PLAN-03)', () => {
  const left = (stationId: string, fuel: string, litres: number, reason: string) => ({
    stationId,
    fuelTypeId: fuel,
    fuel,
    litres,
    reason,
  });

  it('names the station, the fuel, the litres and the reason', () => {
    expect(fixedRefusalText([left('ST014', 'Petrol 95', 7_001, tankRefusal(3_000))])).toBe(
      'ST014 Petrol 95 7,001 L: the tank has only 3,000 L of free space',
    );
    expect(tankRefusal(null)).toBe('no data is available for this tank');
  });

  it('the fuels of a station with the same reason share it; another station has its own', () => {
    const reason = 'no warehouse has all of it left';
    expect(
      fixedRefusalText([
        left('ST014', 'Petrol 95', 7_000, reason),
        left('ST014', 'Diesel', 500, reason),
        left('ST002', 'Diesel', 100, 'other'),
      ]),
    ).toBe(`ST014 Petrol 95 7,000 L and Diesel 500 L: ${reason}; ST002 Diesel 100 L: other`);
  });

  it('a rejected delivery has its own full sentence (TPL-UNS-02)', () => {
    expect(notDispatchedReason()).toBe('Not dispatched: the manager rejected this delivery.');
  });
});
