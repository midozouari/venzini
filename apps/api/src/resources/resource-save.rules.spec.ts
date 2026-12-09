// P4-T2 API-07 save rules (SDD 5.6.3, FR-07 to FR-11), STQA techniques:
// - decision table R1-R9 (IDs valid / duplicate / first save / changed / open trip → outcome);
// - equivalence classes per list (known, unknown, inactive, duplicate) and the error's field path;
// - the merge: request value, else the latest value, else unavailable / 0 L; inactive masters dropped.
import type { SaveResourcesRequest } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { VenziniError } from '../core/errors/venzini-error';
import {
  type ActiveMasters,
  baseOf,
  checkRows,
  hasChange,
  mergeRows,
  openTripWarnings,
} from './resource-save.rules';
import type { ResourceVersionRecord } from './resource.repository';

const masters: ActiveMasters = {
  tankerIds: ['T-01', 'T-02', 'T-03'],
  driverIds: ['D-01', 'D-02'],
  warehouseIds: ['WH-NOR', 'WH-RIV'],
  fuelTypeIds: ['P95', 'DIESEL'],
};

const latest: ResourceVersionRecord = {
  resource_version_id: 'RV-0192',
  delivery_day: '2026-11-03',
  version_no: 3,
  locked: false,
  saved_by: { id: 'u-1', full_name: 'Karim B.' },
  saved_at: '2026-11-01T16:40:00.000Z',
  // T-09 was made inactive after version 3: its row is not copied.
  tankers: [
    { tanker_id: 'T-01', available: true },
    { tanker_id: 'T-02', available: false },
    { tanker_id: 'T-09', available: true },
  ],
  drivers: [{ driver_id: 'D-01', available: true }],
  stock: [
    { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', fuel_display_order: 2, stock_l: 480000 },
    { warehouse_id: 'WH-NOR', fuel_type_id: 'P95', fuel_display_order: 1, stock_l: 120000 },
  ],
};

const body = (over: Partial<SaveResourcesRequest> = {}): SaveResourcesRequest => ({
  tankers: [],
  drivers: [],
  stock: [],
  ...over,
});

function errorOf(run: () => void): VenziniError {
  try {
    run();
  } catch (e) {
    if (e instanceof VenziniError) return e;
    throw e;
  }
  throw new Error('expected a VenziniError');
}

describe('checkRows: every ID exists and is active, no row twice (ERR-VAL-02)', () => {
  it.each([
    [
      'unknown tanker',
      body({ tankers: [{ tanker_id: 'T-99', available: true }] }),
      'Tanker ID',
      'must be an active tanker',
      'tankers[0].tanker_id',
    ],
    [
      'inactive tanker (not in the active list)',
      body({
        tankers: [
          { tanker_id: 'T-01', available: true },
          { tanker_id: 'T-09', available: true },
        ],
      }),
      'Tanker ID',
      'must be an active tanker',
      'tankers[1].tanker_id',
    ],
    [
      'unknown driver',
      body({ drivers: [{ driver_id: 'D-77', available: false }] }),
      'Driver ID',
      'must be an active driver',
      'drivers[0].driver_id',
    ],
    [
      'unknown or inactive warehouse',
      body({ stock: [{ warehouse_id: 'WH-SUD', fuel_type_id: 'P95', stock_l: 1 }] }),
      'Warehouse ID',
      'must be an active warehouse',
      'stock[0].warehouse_id',
    ],
    [
      'unknown fuel type',
      body({ stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'LPG', stock_l: 1 }] }),
      'Fuel type ID',
      'must be a fuel type',
      'stock[0].fuel_type_id',
    ],
    [
      'duplicate tanker (the later row is named)',
      body({
        tankers: [
          { tanker_id: 'T-01', available: true },
          { tanker_id: 'T-02', available: true },
          { tanker_id: 'T-01', available: false },
        ],
      }),
      'Tanker ID',
      'must appear only once',
      'tankers[2].tanker_id',
    ],
    [
      'duplicate driver',
      body({
        drivers: [
          { driver_id: 'D-02', available: true },
          { driver_id: 'D-02', available: true },
        ],
      }),
      'Driver ID',
      'must appear only once',
      'drivers[1].driver_id',
    ],
    [
      'duplicate warehouse + fuel pair',
      body({
        stock: [
          { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 1 },
          { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 2 },
          { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 3 },
        ],
      }),
      'Warehouse and fuel type',
      'must appear only once',
      'stock[2].warehouse_id',
    ],
  ])('%s', (_, request, field, rule, path) => {
    expect(errorOf(() => checkRows(request, masters))).toMatchObject({
      code: 'ERR-VAL-02',
      params: { field, rule },
      field: path,
    });
  });

  it('checks tankers, then drivers, then stock, each in row order (first error wins)', () => {
    const e = errorOf(() =>
      checkRows(
        body({
          tankers: [{ tanker_id: 'T-01', available: true }],
          drivers: [{ driver_id: 'D-99', available: true }],
          stock: [{ warehouse_id: 'WH-XX', fuel_type_id: 'P95', stock_l: 1 }],
        }),
        masters,
      ),
    );
    expect(e.field).toBe('drivers[0].driver_id');
  });

  it('names an unknown ID before a duplicate of an earlier row', () => {
    const e = errorOf(() =>
      checkRows(
        body({
          tankers: [
            { tanker_id: 'T-99', available: true },
            { tanker_id: 'T-99', available: true },
          ],
        }),
        masters,
      ),
    );
    expect(e.params).toMatchObject({ rule: 'must be an active tanker' });
    expect(e.field).toBe('tankers[0].tanker_id');
  });

  it('accepts known, active, distinct rows and empty lists', () => {
    expect(() =>
      checkRows(
        body({
          tankers: [
            { tanker_id: 'T-01', available: true },
            { tanker_id: 'T-02', available: true },
          ],
          stock: [
            { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 0 },
            { warehouse_id: 'WH-NOR', fuel_type_id: 'P95', stock_l: 0 },
          ],
        }),
        masters,
      ),
    ).not.toThrow();
    expect(() => checkRows(body(), masters)).not.toThrow();
  });
});

describe('hasChange: at least one value changed', () => {
  const base = baseOf(latest);

  it.each([
    ['tanker true → false', body({ tankers: [{ tanker_id: 'T-01', available: false }] }), true],
    ['tanker same value', body({ tankers: [{ tanker_id: 'T-01', available: true }] }), false],
    [
      'tanker not in the latest, true',
      body({ tankers: [{ tanker_id: 'T-03', available: true }] }),
      true,
    ],
    [
      'tanker not in the latest, false (= default)',
      body({ tankers: [{ tanker_id: 'T-03', available: false }] }),
      false,
    ],
    [
      'driver not in the latest, true',
      body({ drivers: [{ driver_id: 'D-02', available: true }] }),
      true,
    ],
    [
      'driver not in the latest, false (= default)',
      body({ drivers: [{ driver_id: 'D-02', available: false }] }),
      false,
    ],
    [
      'stock 480000 → 479999',
      body({ stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 479999 }] }),
      true,
    ],
    [
      'stock same value',
      body({ stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 480000 }] }),
      false,
    ],
    [
      'stock not in the latest, 0 (= default)',
      body({ stock: [{ warehouse_id: 'WH-NOR', fuel_type_id: 'DIESEL', stock_l: 0 }] }),
      false,
    ],
    ['empty request', body(), false],
  ])('%s → %s', (_, request, expected) => {
    expect(hasChange(request, base)).toBe(expected);
  });
});

describe('mergeRows: a full new version', () => {
  it('first save: rows left out are unavailable and 0 L; every active master is covered', () => {
    const rows = mergeRows(
      body({
        tankers: [{ tanker_id: 'T-02', available: true }],
        stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 7000 }],
      }),
      baseOf(null),
      masters,
    );
    expect(rows).toEqual({
      tankers: [
        { tanker_id: 'T-01', available: false },
        { tanker_id: 'T-02', available: true },
        { tanker_id: 'T-03', available: false },
      ],
      drivers: [
        { driver_id: 'D-01', available: false },
        { driver_id: 'D-02', available: false },
      ],
      stock: [
        { warehouse_id: 'WH-NOR', fuel_type_id: 'P95', stock_l: 0 },
        { warehouse_id: 'WH-NOR', fuel_type_id: 'DIESEL', stock_l: 0 },
        { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 7000 },
        { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 0 },
      ],
    });
  });

  it('later save: request value, else the latest value; an inactive master is not copied', () => {
    const rows = mergeRows(
      body({ stock: [{ warehouse_id: 'WH-NOR', fuel_type_id: 'P95', stock_l: 0 }] }),
      baseOf(latest),
      masters,
    );
    expect(rows.tankers).toEqual([
      { tanker_id: 'T-01', available: true },
      { tanker_id: 'T-02', available: false },
      { tanker_id: 'T-03', available: false },
    ]);
    expect(rows.drivers).toEqual([
      { driver_id: 'D-01', available: true },
      { driver_id: 'D-02', available: false },
    ]);
    expect(rows.stock).toEqual([
      { warehouse_id: 'WH-NOR', fuel_type_id: 'P95', stock_l: 0 },
      { warehouse_id: 'WH-NOR', fuel_type_id: 'DIESEL', stock_l: 0 },
      { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 0 },
      { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 480000 },
    ]);
  });
});

describe('openTripWarnings: WARN-RES-01', () => {
  const rows = mergeRows(body(), baseOf(latest), masters); // T-01 available, T-02 and T-03 not

  it('warns once per available tanker, with its most recent open trip', () => {
    expect(
      openTripWarnings(rows, [
        { tanker_id: 'T-01', route_id: 'R-0011', delivery_day: '2026-11-01' },
        { tanker_id: 'T-01', route_id: 'R-0004', delivery_day: '2026-10-31' },
      ]),
    ).toEqual([
      {
        code: 'WARN-RES-01',
        tanker_id: 'T-01',
        route_id: 'R-0011',
        message:
          'Tanker T-01 has not returned from trip R-0011. Check before marking it available.',
      },
    ]);
  });

  it('does not warn for an unavailable tanker, or when there is no open trip', () => {
    expect(
      openTripWarnings(rows, [
        { tanker_id: 'T-02', route_id: 'R-0012', delivery_day: '2026-11-01' },
      ]),
    ).toEqual([]);
    expect(openTripWarnings(rows, [])).toEqual([]);
  });
});

// Decision table (SDD 5.6.3 + the user's answers). Columns: IDs valid | duplicate | first save |
// changed | available tanker with an older departed trip → outcome. The API test repeats R3-R7 on
// PostgreSQL (resources-save.e2e-spec.ts).
describe('decision table R1-R9', () => {
  type Outcome = 'unknown ID' | 'duplicate' | 'nothing changed' | 'saved';
  function decide(request: SaveResourcesRequest, first: boolean): Outcome {
    try {
      checkRows(request, masters);
    } catch (e) {
      const rule = (e as VenziniError).params.rule;
      return rule === 'must appear only once' ? 'duplicate' : 'unknown ID';
    }
    const base = baseOf(first ? null : latest);
    if (!first && !hasChange(request, base)) return 'nothing changed';
    return 'saved';
  }
  const trips = [{ tanker_id: 'T-02', route_id: 'R-0011', delivery_day: '2026-11-01' }];
  const warningsOf = (request: SaveResourcesRequest, first: boolean) =>
    openTripWarnings(mergeRows(request, baseOf(first ? null : latest), masters), trips).length;

  const t02 = (available: boolean) => body({ tankers: [{ tanker_id: 'T-02', available }] });
  const rows: [string, SaveResourcesRequest, boolean, Outcome, number][] = [
    [
      'R1 unknown ID',
      body({ tankers: [{ tanker_id: 'T-99', available: true }] }),
      false,
      'unknown ID',
      0,
    ],
    [
      'R2 duplicate',
      body({
        drivers: [
          { driver_id: 'D-01', available: true },
          { driver_id: 'D-01', available: false },
        ],
      }),
      false,
      'duplicate',
      0,
    ],
    ['R3 nothing changed', t02(false), false, 'nothing changed', 0],
    [
      'R4 changed, no open trip',
      body({ drivers: [{ driver_id: 'D-02', available: true }] }),
      false,
      'saved',
      0,
    ],
    ['R5 changed, available tanker with an open trip', t02(true), false, 'saved', 1],
    ['R6 first save, empty lists', body(), true, 'saved', 0],
    ['R7 first save, tanker with an open trip available', t02(true), true, 'saved', 1],
    [
      'R8 inactive ID',
      body({ tankers: [{ tanker_id: 'T-09', available: false }] }),
      false,
      'unknown ID',
      0,
    ],
    [
      'R9 changed, tanker with an open trip left unavailable',
      body({ stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 1 }] }),
      false,
      'saved',
      0,
    ],
  ];

  it.each(rows)('%s', (_, request, first, outcome, warnings) => {
    expect(decide(request, first)).toBe(outcome);
    if (outcome === 'saved') expect(warningsOf(request, first)).toBe(warnings);
  });
});
