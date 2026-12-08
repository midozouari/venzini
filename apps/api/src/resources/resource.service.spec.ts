// P4-T1 ResourceService.get (API-06, SDD 5.6.3; FR-07 to FR-09, FR-12, FR-13):
// (the day itself is checked by the contract's LocalDate: contracts validation.test.ts and the API test)
// - no version → 404 ERR-API-01;
// - mapping: master data joined, rows sorted by ID, stock by warehouse then fuel display order, the
//   latest open trip per tanker only, a row without master data fails loudly.
import { describe, expect, it, vi } from 'vitest';
import { VenziniError } from '../core/errors/venzini-error';
import type { ReferenceDataRepository } from '../data/reference-data.repository';
import type {
  OpenTripRecord,
  ResourceRepository,
  ResourceVersionRecord,
} from './resource.repository';
import { ResourceService } from './resource.service';

const version = (over: Partial<ResourceVersionRecord> = {}): ResourceVersionRecord => ({
  resource_version_id: 'RV-0192',
  delivery_day: '2026-11-03',
  version_no: 3,
  locked: false,
  saved_by: { id: 'u-1', full_name: 'Karim B.' },
  saved_at: '2026-11-01T16:40:00.000Z',
  tankers: [
    { tanker_id: 'T-02', available: false },
    { tanker_id: 'T-01', available: true },
  ],
  drivers: [
    { driver_id: 'D-02', available: true },
    { driver_id: 'D-01', available: false },
  ],
  stock: [
    { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', fuel_display_order: 2, stock_l: 480000 },
    { warehouse_id: 'WH-NOR', fuel_type_id: 'DIESEL', fuel_display_order: 2, stock_l: 380000 },
    { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', fuel_display_order: 1, stock_l: 0 },
  ],
  ...over,
});

const tankers = [
  {
    tanker_id: 'T-01',
    capacity_l: 36000,
    compartments: [12000, 12000, 12000],
    consumption_l_per_km: 0.35,
    home_warehouse_id: 'WH-RIV',
    status: 'active' as const,
  },
  {
    tanker_id: 'T-02',
    capacity_l: 32000,
    compartments: [8000, 8000, 8000, 8000],
    consumption_l_per_km: 0.33,
    home_warehouse_id: 'WH-NOR',
    status: 'inactive' as const,
  },
];
const drivers = [
  {
    driver_id: 'D-01',
    full_name: 'Sami B.',
    home_warehouse_id: 'WH-NOR',
    status: 'active' as const,
  },
  {
    driver_id: 'D-02',
    full_name: 'Hatem L.',
    home_warehouse_id: 'WH-RIV',
    status: 'active' as const,
  },
];

function service(latest: ResourceVersionRecord | null, openTrips: OpenTripRecord[] = []) {
  const repo = {
    latest: vi.fn().mockResolvedValue(latest),
    openTrips: vi.fn().mockResolvedValue(openTrips),
  };
  const reference = {
    tankers: vi.fn().mockResolvedValue(tankers),
    drivers: vi.fn().mockResolvedValue(drivers),
  };
  return {
    repo,
    svc: new ResourceService(
      repo as unknown as ResourceRepository,
      reference as unknown as ReferenceDataRepository,
    ),
  };
}

async function errorOf(p: Promise<unknown>): Promise<VenziniError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof VenziniError) return e;
    throw e;
  }
  throw new Error('expected a VenziniError');
}

describe('ResourceService.get', () => {
  it('gives 404 ERR-API-01 when no resources were saved for the day', async () => {
    const { svc } = service(null);
    expect(await errorOf(svc.get('2026-11-05'))).toMatchObject({ code: 'ERR-API-01' });
  });

  it('joins the master data and sorts every list', async () => {
    const { svc, repo } = service(version());
    const r = await svc.get('2026-11-03');

    expect(repo.openTrips).toHaveBeenCalledWith(['T-02', 'T-01'], '2026-11-03');
    expect(r).toMatchObject({
      delivery_day: '2026-11-03',
      resource_version_id: 'RV-0192',
      version_no: 3,
      locked: false,
      updated_by: { id: 'u-1', full_name: 'Karim B.' },
      updated_at: '2026-11-01T16:40:00.000Z',
    });
    expect(r.tankers).toEqual([
      {
        tanker_id: 'T-01',
        capacity_l: 36000,
        compartments: [12000, 12000, 12000],
        home_warehouse_id: 'WH-RIV',
        available: true,
        open_trip: null,
      },
      {
        tanker_id: 'T-02',
        capacity_l: 32000,
        compartments: [8000, 8000, 8000, 8000],
        home_warehouse_id: 'WH-NOR',
        available: false,
        open_trip: null,
      },
    ]);
    expect(r.drivers).toEqual([
      { driver_id: 'D-01', full_name: 'Sami B.', home_warehouse_id: 'WH-NOR', available: false },
      { driver_id: 'D-02', full_name: 'Hatem L.', home_warehouse_id: 'WH-RIV', available: true },
    ]);
    expect(r.stock).toEqual([
      { warehouse_id: 'WH-NOR', fuel_type_id: 'DIESEL', stock_l: 380000 },
      { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 0 },
      { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 480000 },
    ]);
  });

  it('shows the first (latest) open trip of each tanker only', async () => {
    const { svc } = service(version(), [
      { tanker_id: 'T-02', route_id: 'R-0011', delivery_day: '2026-11-01' },
      { tanker_id: 'T-02', route_id: 'R-0004', delivery_day: '2026-10-31' },
    ]);
    const r = await svc.get('2026-11-03');
    expect(r.tankers.map((t) => t.open_trip)).toEqual([
      null,
      { route_id: 'R-0011', delivery_day: '2026-11-01' },
    ]);
  });

  it('keeps the locked flag of the version (BR-30)', async () => {
    const { svc } = service(version({ locked: true }));
    expect((await svc.get('2026-11-03')).locked).toBe(true);
  });

  it('fails loudly when a version row has no master record', async () => {
    const { svc } = service(version({ tankers: [{ tanker_id: 'T-99', available: true }] }));
    await expect(svc.get('2026-11-03')).rejects.toThrow('No master record for T-99');
  });
});
