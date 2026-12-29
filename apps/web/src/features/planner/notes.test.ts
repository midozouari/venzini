import type { PlanView } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { fixtures } from '@/mocks/fixtures';
import { routeKey } from './edit';
import { unservedLines } from './parts';
import { planNotes } from './PlanNotes';

const base = fixtures.optimal.view as PlanView;
const fuelName = (id: string) => ({ DIESEL: 'Diesel', P95: 'Petrol 95' })[id] ?? id;
const served = base.routes[0]!.stops[0]!.station_id;
const missing = (station_id: string, fuel_type_id: string, reason: string, risk = 'low') =>
  ({ station_id, fuel_type_id, reason, risk_level: risk, hours_to_stockout: 40 }) as never;
const sentences = (...unserved: PlanView['unserved']) =>
  unservedLines({ ...base, unserved }, fuelName).map((l) => [l.risk, l.sentence]);

describe('unserved stations (FR-38)', () => {
  it('one line for a station without any delivery, with its highest risk', () => {
    expect(
      sentences(
        missing('ST999', 'P95', 'no stock left'),
        missing('ST999', 'DIESEL', 'no stock left', 'high'),
      ),
    ).toEqual([
      ['high', "ST999 is not served today: no stock left. It moves up in tomorrow's plan."],
    ]);
  });

  it('a station that gets its other fuel is served: only the missing fuel is named', () => {
    expect(sentences(missing(served, 'DIESEL', 'no stock left'))).toEqual([
      ['low', `${served} gets no Diesel today: no stock left.`],
    ]);
  });

  it('a rejected delivery is never promised for tomorrow (TPL-UNS-02)', () => {
    const reason = 'Not dispatched: the manager rejected this delivery.';
    expect(sentences(missing('ST999', 'P95', reason), missing('ST999', 'DIESEL', reason))).toEqual([
      ['low', `ST999: ${reason}`],
    ]);
  });
});

it('planNotes says every field that no other part of the page shows', () => {
  const quiet: PlanView = {
    ...base,
    partly_served: [],
    data_unavailable: [],
    unpaired_tankers: [],
    warehouse_fallbacks: [],
    plan: { ...base.plan, time_limited: false },
  };
  expect(planNotes(quiet, fuelName)).toEqual([]);
  expect(
    planNotes(
      {
        ...quiet,
        plan: { ...quiet.plan, time_limited: true },
        partly_served: [
          { station_id: 'ST001', fuel_type_id: 'DIESEL', requested_l: 12000, delivered_l: 9000 },
        ],
        data_unavailable: [
          { station_id: 'ST017', code: 'ERR-DATA-01', reason: 'No Diesel tank level' },
        ],
        unpaired_tankers: ['T-04'],
        warehouse_fallbacks: [
          {
            station_id: 'ST002',
            fuel_type_id: 'P95',
            warehouse_id: 'WH-A',
            nearest_warehouse_id: 'WH-B',
            reason: 'ST002 gets Petrol 95 from WH-A.',
          },
        ],
      },
      fuelName,
    ),
  ).toEqual([
    'ST001 gets 9,000 L of the 12,000 L of Diesel it needs.',
    'Data unavailable for ST017: no Diesel tank level.',
    'Tanker T-04 is not used: no driver is available at its warehouse.',
    'ST002 gets Petrol 95 from WH-A.',
    'The calculation reached its time limit: this is the best plan found until then.',
  ]);
});

it('routeKey does not change with the IDs of an edited plan', () => {
  const route = base.routes[0]!;
  expect(routeKey({ ...route, route_id: 'R-999' })).toBe(routeKey(route));
});
