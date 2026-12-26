// P7 Build 1: the strict schemas of plan.inputs and plan.constraints.
import { describe, expect, it } from 'vitest';
import { kitProblem, oneDepot } from '../testing/routing-kit';
import { PlanConstraints, PlanInputs } from './plan-inputs';

const kit = kitProblem(
  oneDepot([
    { id: 'S1', x: 3, y: 4, fuels: [{ fuel: 'P95', litres: 5000, hours: 10.123456789 }] },
    { id: 'S2', x: 5, y: 1, fuels: [{ fuel: 'DIESEL', litres: 3000 }] },
  ]),
);

// The kit counts its ranks from 0; a real ranking starts at 1.
const problem = { ...kit, stations: kit.stations.map((s, i) => ({ ...s, rank: i + 1 })) };

describe('PlanInputs', () => {
  it('gives the same problem back after JSON, to the last decimal', () => {
    expect(PlanInputs.parse(JSON.parse(JSON.stringify(problem)))).toStrictEqual(problem);
  });

  it.each([
    ['an unknown key', { ...problem, note: 'x' }],
    ['a missing list', { ...problem, drivers: undefined }],
    [
      'litres that are not whole',
      {
        ...problem,
        warehouses: [{ warehouseId: 'W1', stock: [{ fuelTypeId: 'P95', stockL: 0.5 }] }],
      },
    ],
  ])('refuses %s', (_, value) => {
    expect(PlanInputs.safeParse(value).success).toBe(false);
  });
});

describe('PlanConstraints', () => {
  const fixed = {
    station_id: 'ST014',
    fuel_type_id: 'P95',
    litres: 7001,
    recommended_l: 8000,
    edit_id: 'ED-0001',
  };
  const rejected = {
    station_id: 'ST006',
    risk_level: 'high',
    hours_to_stockout: 6.5,
    fuel_type_ids: ['P95'],
  };

  it('reads {} as none, and keeps fixed litres (0 included) and rejected stations', () => {
    expect(PlanConstraints.parse({})).toEqual({ fixed: [], rejected: [] });
    const both = {
      fixed: [fixed, { ...fixed, fuel_type_id: 'DIESEL', litres: 0 }],
      rejected: [rejected],
    };
    expect(PlanConstraints.parse(both)).toEqual(both);
  });

  it.each([
    ['half a litre', { fixed: [{ ...fixed, litres: 7000.5 }] }],
    ['litres below 0', { fixed: [{ ...fixed, litres: -1 }] }],
    ['an unknown key', { fixed: [{ ...fixed, user: 'x' }] }],
    ['a rejection without a fuel', { rejected: [{ ...rejected, fuel_type_ids: [] }] }],
    ['an unknown list', { kept: [] }],
  ])('refuses %s', (_, value) => {
    expect(PlanConstraints.safeParse(value).success).toBe(false);
  });
});
