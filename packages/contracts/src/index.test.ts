import { describe, expect, it } from 'vitest';
import {
  API_BASE_PATH,
  canCall,
  capSimilarStationsConfidence,
  CreateStationRequest,
  DecisionQuery,
  EditRequest,
  fillTemplate,
  formatMessage,
  FORECAST_DAYS,
  hasShortHistory,
  increaseSeverity,
  isUncertain,
  latenessSeverity,
  LimitsQuery,
  MIN_SALES_DAYS,
  PlanNotes,
  riskLevelFromHours,
  roundHalfEven,
  SALES_WINDOW_DAYS,
  salesDaysInWindow,
  SaveResourcesRequest,
  SIMILAR_STATIONS_CONFIDENCE_CAP_PCT,
  STOCK_MAX_L,
  toValidationFailure,
  UpdateTripRequest,
} from './index';

describe('contracts', () => {
  it('uses the /api/v1 base path (SDD 5.6.1)', () => {
    expect(API_BASE_PATH).toBe('/api/v1');
  });
});

describe('SRS rules (rules.ts)', () => {
  it('classifies 23/24/72/73 h as high/medium/medium/low (BR-26, AC-06)', () => {
    expect([23, 24, 72, 73].map(riskLevelFromHours)).toEqual(['high', 'medium', 'medium', 'low']);
    expect(riskLevelFromHours(null)).toBe('low');
  });

  it('classifies fractional hours on the right side of 24 h and 72 h (BR-26, FR-24)', () => {
    expect([23.99, 24.0, 72.0, 72.01].map(riskLevelFromHours)).toEqual([
      'high',
      'medium',
      'medium',
      'low',
    ]);
  });

  it('forecasts 7 days (FR-18)', () => {
    expect(FORECAST_DAYS).toBe(7);
  });

  it('needs 14 days of sales in the last 28, else similar stations capped at 60% (FR-83)', () => {
    expect([SALES_WINDOW_DAYS, MIN_SALES_DAYS, SIMILAR_STATIONS_CONFIDENCE_CAP_PCT]).toEqual([
      28, 14, 60,
    ]);
    expect([0, 13, 14, 28].map(hasShortHistory)).toEqual([true, true, false, false]);
    expect([95, 61, 60, 59].map(capSimilarStationsConfidence)).toEqual([60, 60, 60, 59]);
    // A capped forecast is always uncertain (BR-27): 60% < 70%.
    expect(isUncertain(capSimilarStationsConfidence(95))).toBe(true);
  });

  it('counts sales days in the 28 days up to the reference date: each date once, edges included (FR-83)', () => {
    const ref = '2026-11-02';
    // 06 Oct is the first day of the window (ref − 27), 05 Oct is outside; 03 Nov is after ref.
    expect(salesDaysInWindow(['2026-10-06', '2026-11-02'], ref)).toBe(2);
    expect(salesDaysInWindow(['2026-10-05', '2026-11-03'], ref)).toBe(0);
    expect(salesDaysInWindow(['2026-10-20', '2026-10-20'], ref)).toBe(1);
    expect(salesDaysInWindow([], ref)).toBe(0);
    // Across a month and a year end.
    expect(salesDaysInWindow(['2026-12-05', '2027-01-01'], '2027-01-01')).toBe(2);
    expect(salesDaysInWindow(['2026-12-04'], '2027-01-01')).toBe(0);
  });

  it('flags 69% as uncertain and 70% as not (BR-27, AC-05)', () => {
    expect([isUncertain(69), isUncertain(70)]).toEqual([true, false]);
  });

  it('grades lateness 60/61/180/181 min and increases 9.9/10/25/25.1% (D-18, FR-63)', () => {
    expect([60, 61, 180, 181].map(latenessSeverity)).toEqual(['low', 'medium', 'medium', 'high']);
    expect([9.9, 10, 25, 25.1].map(increaseSeverity)).toEqual(['low', 'medium', 'medium', 'high']);
  });

  it('rounds money half to even (ALG-05)', () => {
    expect([roundHalfEven(0.125, 2), roundHalfEven(0.135, 2), roundHalfEven(66.2112, 2)]).toEqual([
      0.12, 0.14, 66.21,
    ]);
  });
});

describe('messages and templates', () => {
  it('fills error messages (SRS 14.2)', () => {
    expect(formatMessage('ERR-VAL-05a', { tanker: 'T-01', max: '8,000' })).toBe(
      'This quantity exceeds the space left on tanker T-01. Enter 8,000 L or less.',
    );
  });

  it('has a second ERR-VAL-04 text for a partly decided day (P6-T5)', () => {
    expect(formatMessage('ERR-VAL-04', { day: '03 Nov 2026' }, 'partly_decided')).toBe(
      "Some deliveries for 03 Nov 2026 are already decided, so a new plan can't be generated.",
    );
  });

  it('refuses to invent a missing template value (ALG-08)', () => {
    expect(() => fillTemplate('TPL-EDIT-04', { station: 'ST014' })).toThrow();
  });
});

describe('access (SDD 6.1.1)', () => {
  it('lets only managers decide and only dispatchers save resources', () => {
    expect(['manager', 'dispatcher', 'admin'].map((r) => canCall('API-15', r as never))).toEqual([
      true,
      false,
      false,
    ]);
    expect(['manager', 'dispatcher', 'admin'].map((r) => canCall('API-07', r as never))).toEqual([
      false,
      true,
      false,
    ]);
    expect(canCall('API-17', 'admin')).toBe(true);
    expect(canCall('API-03', null)).toBe(false);
  });
});

describe('PlanNotes: what a plan stores in plan.notes (P6-T5)', () => {
  const full = {
    fallback_forecast: [{ station_id: 'ST020', fuel_type_id: 'P95', confidence: 60 }],
    data_unavailable: [
      {
        station_id: 'ST017',
        tank_count: 2,
        missing: [{ fuel_type_id: 'P95', what: 'tank_level' }],
      },
    ],
    warehouse_fallbacks: [
      {
        station_id: 'ST007',
        fuel_type_id: 'P95',
        warehouse_id: 'WH-RIV',
        nearest_warehouse_id: 'WH-NOR',
      },
    ],
    partly_served: [
      { station_id: 'ST001', fuel_type_id: 'P95', requested_l: 8000, delivered_l: 5000 },
    ],
    unpaired_tankers: ['T-06'],
    cost_missing: [{ what: 'fuel_price' }, { what: 'consumption', tanker_id: 'T-03' }],
    unserved_causes: [
      {
        station_id: 'ST005',
        fuel_type_id: 'P95',
        cause: { code: 'capacity', warehouse_id: 'WH-RIV', need_l: 9000, max_free_l: 4000 },
      },
      {
        station_id: 'ST006',
        fuel_type_id: 'DSL',
        cause: { code: 'no_stock', warehouse_id: null },
      },
    ],
  };

  it('keeps the values as they are, and reads {} (a plan made before the column) as nothing noted', () => {
    expect(PlanNotes.parse(full)).toEqual(full);
    expect(PlanNotes.parse({})).toEqual({
      fallback_forecast: [],
      data_unavailable: [],
      warehouse_fallbacks: [],
      partly_served: [],
      unpaired_tankers: [],
      cost_missing: [],
      unserved_causes: [],
    });
  });

  it('refuses an unknown key, at the top and in every list', () => {
    expect(PlanNotes.safeParse({ ...full, reason: 'text' }).success).toBe(false);
    const lists = [
      'fallback_forecast',
      'data_unavailable',
      'warehouse_fallbacks',
      'partly_served',
      'cost_missing',
      'unserved_causes',
    ] as const;
    for (const key of lists) {
      const withExtra = { ...full, [key]: [{ ...full[key][0], reason: 'text' }] };
      expect(PlanNotes.safeParse(withExtra).success, key).toBe(false);
    }
    const tank = {
      ...full.data_unavailable[0],
      missing: [{ ...full.data_unavailable[0]!.missing[0], reason: 'x' }],
    };
    expect(PlanNotes.safeParse({ ...full, data_unavailable: [tank] }).success).toBe(false);
  });

  it.each([
    [
      'a full delivery is not partly served',
      { partly_served: [{ ...full.partly_served[0], delivered_l: 8000 }] },
    ],
    [
      'nothing delivered is unserved, not partly served',
      { partly_served: [{ ...full.partly_served[0], delivered_l: 0 }] },
    ],
    [
      'a station with nothing missing',
      { data_unavailable: [{ ...full.data_unavailable[0], missing: [] }] },
    ],
    [
      'a cause with a value of another cause',
      {
        unserved_causes: [
          { ...full.unserved_causes[1], cause: { code: 'no_distance', warehouse_id: 'WH-RIV' } },
        ],
      },
    ],
    ['an unknown kind of missing cost', { cost_missing: [{ what: 'driver' }] }],
    [
      'a confidence above 100',
      { fallback_forecast: [{ ...full.fallback_forecast[0], confidence: 101 }] },
    ],
  ])('refuses: %s', (_name, change) => {
    expect(PlanNotes.safeParse({ ...full, ...change }).success).toBe(false);
  });
});

describe('request schemas', () => {
  it('chooses the edit schema by kind and rejects unknown fields (API-13)', () => {
    expect(EditRequest.safeParse({ kind: 'reset', expected_version: 4 }).success).toBe(true);
    expect(
      EditRequest.safeParse({ kind: 'reorder', expected_version: 4, stop_id: 'S-01' }).success,
    ).toBe(false);
    expect(EditRequest.safeParse({ kind: 'reset', expected_version: 4, extra: 1 }).success).toBe(
      false,
    );
  });

  it.each([
    ['stop_id of a reorder', EditRequest, { kind: 'reorder', position: 1 }, 'stop_id'],
    [
      'to_route_id of a move',
      EditRequest,
      { kind: 'move', stop_id: 'S-01', position: 1 },
      'to_route_id',
    ],
    [
      'stop_id of a move',
      EditRequest,
      { kind: 'move', to_route_id: 'R-1', position: 1 },
      'stop_id',
    ],
    [
      'stop_id of a quantity',
      EditRequest,
      { kind: 'quantity', fuel_type_id: 'P95', litres: 1 },
      'stop_id',
    ],
    [
      'fuel_type_id of a quantity',
      EditRequest,
      { kind: 'quantity', stop_id: 'S-01', litres: 1 },
      'fuel_type_id',
    ],
    ['stop of the limits', LimitsQuery, { fuel: 'P95' }, 'stop'],
    ['fuel of the limits', LimitsQuery, { stop: 'S-01' }, 'fuel'],
    ['station of the history', DecisionQuery, {}, 'station'],
    ['user of the history', DecisionQuery, {}, 'user'],
  ])('%s: 40 characters at most (SEC-P7-03, SDD 6.1.3)', (_, schema, rest, field) => {
    const parse = (id: string) =>
      schema.safeParse({
        ...(schema === EditRequest ? { expected_version: 1 } : {}),
        ...rest,
        [field]: id,
      });
    expect(parse('x'.repeat(40)).success).toBe(true);
    expect(parse('x'.repeat(41)).error?.issues[0]).toMatchObject({
      code: 'too_big',
      path: [field],
    });
  });

  it('names the field when a safety stock is above capacity (FR-06)', () => {
    const r = CreateStationRequest.safeParse({
      station_id: 'ST021',
      name: 'Test',
      latitude: 36.8,
      longitude: 10.2,
      region: 'Tunis North',
      window_open: '06:00',
      window_close: '18:00',
      tanks: [
        { fuel_type_id: 'P95', capacity_l: 1000, safety_stock_l: 2000, current_level_l: 500 },
      ],
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['tanks', 0, 'safety_stock_l']);
  });

  it('refuses negative stock (FR-09)', () => {
    expect(
      SaveResourcesRequest.safeParse({
        tankers: [],
        drivers: [],
        stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: -1 }],
      }).success,
    ).toBe(false);
  });

  it.each([
    [-1, 'must be 0 or more'],
    [1.5, 'must be a whole number'],
    [2_147_483_648, 'must be 2,147,483,647 or less'],
  ])('refuses stock %s: %s (FR-09, column limit)', (stock_l, message) => {
    const r = SaveResourcesRequest.safeParse({
      tankers: [],
      drivers: [],
      stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l }],
    });
    expect(r.error?.issues[0]?.message).toBe(message);
    expect(r.error?.issues[0]?.path).toEqual(['stock', 0, 'stock_l']);
  });

  it.each([0, 1, STOCK_MAX_L])('accepts stock %s', (stock_l) => {
    expect(
      SaveResourcesRequest.safeParse({
        tankers: [],
        drivers: [],
        stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l }],
      }).success,
    ).toBe(true);
  });
});

describe('API-08 body (UpdateTripRequest): the cancel key picks the form', () => {
  const failure = (body: unknown) => {
    const r = UpdateTripRequest.safeParse(body);
    return r.success ? null : toValidationFailure(r.error);
  };

  it.each([
    [{ actual_departure: '2026-11-01T05:00:00Z' }],
    [{ actual_return: '2026-11-01T13:00:00.250Z' }],
    [{ actual_departure: '2026-11-01T05:00:00Z', actual_return: '2026-11-01T13:00:00Z' }],
    [{ cancel: true, reason: 'x'.repeat(200) }],
  ])('accepts %j', (body) => {
    expect(failure(body)).toBeNull();
  });

  it('stores the reason trimmed', () => {
    expect(UpdateTripRequest.parse({ cancel: true, reason: '  Tanker breakdown ' })).toEqual({
      cancel: true,
      reason: 'Tanker breakdown',
    });
  });

  it.each([
    [
      {},
      {
        code: 'ERR-VAL-02',
        params: { field: 'Request', rule: 'give a departure or a return time' },
      },
    ],
    [{ cancel: true }, { code: 'ERR-VAL-01', params: { field: 'Reason' }, field: 'reason' }],
    [
      { cancel: true, reason: '   ' },
      { code: 'ERR-VAL-01', params: { field: 'Reason' }, field: 'reason' },
    ],
    [
      { cancel: true, reason: 'x'.repeat(201) },
      {
        code: 'ERR-VAL-02',
        params: { field: 'Reason', rule: 'must be 200 characters or less' },
        field: 'reason',
      },
    ],
    [
      { cancel: false, reason: 'Tanker breakdown' },
      {
        code: 'ERR-VAL-02',
        params: { field: 'Cancel', rule: 'must be true to cancel the trip' },
        field: 'cancel',
      },
    ],
    [
      { cancel: true, reason: 'Tanker breakdown', actual_departure: '2026-11-01T05:00:00Z' },
      {
        code: 'ERR-VAL-02',
        params: { field: 'Actual departure', rule: 'this field is not allowed' },
        field: 'actual_departure',
      },
    ],
    [
      { actual_departure: '01/11/2026 05:00' },
      {
        code: 'ERR-VAL-02',
        params: { field: 'Actual departure', rule: 'Invalid ISO datetime' },
        field: 'actual_departure',
      },
    ],
  ])('refuses %j naming the field', (body, expected) => {
    expect(failure(body)).toEqual(expected);
  });
});
