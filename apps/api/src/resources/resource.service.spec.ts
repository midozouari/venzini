// P4-T1 ResourceService.get (API-06, SDD 5.6.3; FR-07 to FR-09, FR-12, FR-13):
// (the day itself is checked by the contract's LocalDate: contracts validation.test.ts and the API test)
// - no version → 404 ERR-API-01;
// - mapping: master data joined, rows sorted by ID, stock by warehouse then fuel display order, the
//   latest open trip per tanker only, a row without master data fails loudly.
// P4-T3: the day lock comes before the latest read; a locked day gives 409 ERR-VAL-04 before any row
// check and writes nothing; a CHECK violation is 409 only when the database says the day is locked.
// P4-T2 ResourceService.save (API-07): version number, saver and fixed-clock time, the merged full
// version, "nothing changed" only after a first save, WARN-RES-01 asked for available tankers only;
// the save decision table R1-R11 (day locked included) through the service, on fake repositories.
// (The rules themselves: resource-save.rules.spec.ts; the database: resources-save.e2e-spec.ts.)
import type { SaveResourcesRequest } from '@venzini/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenziniError } from '../core/errors/venzini-error';
import type { SessionUser } from '../core/security/session-user';
import { FixedClock } from '../testing/fixed-clock';

// The day lock runs SQL; here it only records that it was taken (the API test proves it really waits).
const calls: string[] = [];
vi.mock('../core/prisma/day-lock', async (original) => ({
  ...(await original<typeof import('../core/prisma/day-lock')>()),
  lockDay: vi.fn(async (_tx: unknown, day: string) => {
    calls.push(`lockDay ${day}`);
  }),
}));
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

const NOW = '2026-11-02T07:00:00.000Z';

function service(latest: ResourceVersionRecord | null, openTrips: OpenTripRecord[] = []) {
  const repo = {
    latest: vi.fn(async () => {
      calls.push('latest');
      return latest;
    }),
    isLocked: vi.fn().mockResolvedValue(false),
    openTrips: vi.fn().mockResolvedValue(openTrips),
    transaction: vi.fn((work: (tx: unknown) => Promise<unknown>) => work('tx')),
    createVersion: vi.fn().mockResolvedValue({ resource_version_id: 'RV-0193', version_no: 4 }),
  };
  const reference = {
    tankers: vi.fn().mockResolvedValue(tankers),
    drivers: vi.fn().mockResolvedValue(drivers),
    warehouses: vi.fn().mockResolvedValue([{ warehouse_id: 'WH-NOR' }, { warehouse_id: 'WH-RIV' }]),
    reference: vi.fn().mockResolvedValue({
      fuel_types: [{ fuel_type_id: 'P95' }, { fuel_type_id: 'DIESEL' }],
    }),
  };
  return {
    repo,
    reference,
    svc: new ResourceService(
      repo as unknown as ResourceRepository,
      reference as unknown as ReferenceDataRepository,
      new FixedClock(NOW),
    ),
  };
}

const actor: SessionUser = {
  id: 'u-1',
  fullName: 'Karim B.',
  role: 'dispatcher',
  sessionId: 's-1',
};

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

describe('ResourceService.save', () => {
  const empty = { tankers: [], drivers: [], stock: [] };

  it('writes version 1 on the first save, even with empty lists, at the clock time', async () => {
    const { svc, repo, reference } = service(null);
    await svc.save('2026-11-20', empty, actor);

    expect(reference.tankers).toHaveBeenCalledWith({ status: 'active' });
    expect(reference.drivers).toHaveBeenCalledWith({ status: 'active' });
    expect(reference.warehouses).toHaveBeenCalledWith({ status: 'active' });
    expect(repo.latest).toHaveBeenCalledWith('2026-11-20', 'tx');
    expect(repo.createVersion).toHaveBeenCalledWith('tx', {
      delivery_day: '2026-11-20',
      version_no: 1,
      saved_by: 'u-1',
      saved_at: new Date(NOW),
      tankers: [
        { tanker_id: 'T-01', available: false },
        { tanker_id: 'T-02', available: false },
      ],
      drivers: [
        { driver_id: 'D-01', available: false },
        { driver_id: 'D-02', available: false },
      ],
      stock: [
        { warehouse_id: 'WH-NOR', fuel_type_id: 'P95', stock_l: 0 },
        { warehouse_id: 'WH-NOR', fuel_type_id: 'DIESEL', stock_l: 0 },
        { warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 0 },
        { warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 0 },
      ],
    });
  });

  it('writes latest + 1, keeping the values of rows left out', async () => {
    const { svc, repo } = service(version());
    const r = await svc.save(
      '2026-11-03',
      { ...empty, tankers: [{ tanker_id: 'T-02', available: true }] },
      actor,
    );

    expect(r).toEqual({ resource_version_id: 'RV-0193', version_no: 4, warnings: [] });
    const written = repo.createVersion.mock.calls[0]![1] as Record<string, unknown>;
    expect(written).toMatchObject({
      version_no: 4,
      tankers: [
        { tanker_id: 'T-01', available: true },
        { tanker_id: 'T-02', available: true },
      ],
      drivers: [
        { driver_id: 'D-01', available: false },
        { driver_id: 'D-02', available: true },
      ],
    });
    expect(written.stock).toContainEqual({
      warehouse_id: 'WH-RIV',
      fuel_type_id: 'DIESEL',
      stock_l: 480000,
    });
  });

  it('refuses a save that changes nothing, and writes nothing', async () => {
    const { svc, repo } = service(version());
    const e = await errorOf(
      svc.save(
        '2026-11-03',
        { ...empty, tankers: [{ tanker_id: 'T-01', available: true }] },
        actor,
      ),
    );
    expect(e).toMatchObject({
      code: 'ERR-VAL-02',
      params: { field: 'Resources', rule: 'change at least one value before saving' },
    });
    expect(e.field).toBeUndefined();
    expect(repo.createVersion).not.toHaveBeenCalled();
  });

  it('refuses an unknown ID before anything is written', async () => {
    const { svc, repo } = service(version());
    const e = await errorOf(
      svc.save(
        '2026-11-03',
        { ...empty, drivers: [{ driver_id: 'D-99', available: true }] },
        actor,
      ),
    );
    expect(e).toMatchObject({ code: 'ERR-VAL-02', field: 'drivers[0].driver_id' });
    expect(repo.createVersion).not.toHaveBeenCalled();
  });

  it('asks for open trips of available tankers only and warns without blocking (WARN-RES-01)', async () => {
    const { svc, repo } = service(version(), [
      { tanker_id: 'T-01', route_id: 'R-0011', delivery_day: '2026-11-01' },
    ]);
    const r = await svc.save(
      '2026-11-03',
      { ...empty, drivers: [{ driver_id: 'D-01', available: true }] },
      actor,
    );
    expect(repo.openTrips).toHaveBeenCalledWith(['T-01'], '2026-11-03');
    expect(repo.createVersion).toHaveBeenCalledOnce();
    expect(r.warnings).toEqual([
      {
        code: 'WARN-RES-01',
        tanker_id: 'T-01',
        route_id: 'R-0011',
        message:
          'Tanker T-01 has not returned from trip R-0011. Check before marking it available.',
      },
    ]);
  });
});

describe('ResourceService.save on a decided day (P4-T3, BR-30)', () => {
  const empty = { tankers: [], drivers: [], stock: [] };
  beforeEach(() => {
    calls.length = 0;
  });

  it('takes the day lock before reading the latest version', async () => {
    const { svc } = service(version());
    await svc.save(
      '2026-11-03',
      { ...empty, tankers: [{ tanker_id: 'T-02', available: true }] },
      actor,
    );
    expect(calls).toEqual(['lockDay 2026-11-03', 'latest']);
  });

  it.each([
    ['a valid change', { ...empty, tankers: [{ tanker_id: 'T-02', available: true }] }],
    [
      'an unknown ID (the lock comes first)',
      { ...empty, tankers: [{ tanker_id: 'T-99', available: true }] },
    ],
    ['no change at all', empty],
  ])('refuses %s with 409 ERR-VAL-04 and writes nothing', async (_, body) => {
    const { svc, repo } = service(version({ locked: true }));
    const e = await errorOf(svc.save('2026-11-03', body, actor));
    expect(e).toMatchObject({ code: 'ERR-VAL-04', params: { day: '03 Nov 2026' } });
    expect(repo.createVersion).not.toHaveBeenCalled();
  });

  const checkViolation = Object.assign(new Error('refused'), {
    meta: { driverAdapterError: { cause: { originalCode: '23514' } } },
  });

  it('turns a CHECK violation on a day the database says is locked into 409 ERR-VAL-04', async () => {
    const { svc, repo } = service(version());
    repo.createVersion.mockRejectedValueOnce(checkViolation);
    repo.isLocked.mockResolvedValueOnce(true);
    const e = await errorOf(
      svc.save(
        '2026-11-03',
        { ...empty, tankers: [{ tanker_id: 'T-02', available: true }] },
        actor,
      ),
    );
    expect(e).toMatchObject({ code: 'ERR-VAL-04', params: { day: '03 Nov 2026' } });
    expect(repo.isLocked).toHaveBeenCalledWith('2026-11-03');
  });

  it('lets any other database error through unchanged (a 500)', async () => {
    const { svc, repo } = service(version());
    repo.createVersion.mockRejectedValueOnce(checkViolation); // day not locked: an ordinary CHECK
    const body = { ...empty, tankers: [{ tanker_id: 'T-02', available: true }] };
    await expect(svc.save('2026-11-03', body, actor)).rejects.toBe(checkViolation);
    const other = new Error('connection lost');
    repo.createVersion.mockRejectedValueOnce(other);
    await expect(svc.save('2026-11-03', body, actor)).rejects.toBe(other);
    expect(repo.isLocked).toHaveBeenCalledOnce();
  });
});

// Decision table (SDD 5.6.3, BR-30 + the user's answers), run through ResourceService.save with fake
// repositories: the outcome is the service's own (written or refused), never a copy of its logic.
// Columns: day locked | IDs active | duplicate | first save | changed | available tanker with an older
// departed trip → outcome, warnings. The API test repeats R3-R7 and R10 on PostgreSQL
// (resources-save.e2e-spec.ts, resources-lock.e2e-spec.ts).
describe('decision table R1-R11 (ResourceService.save)', () => {
  type Outcome = 'day locked' | 'unknown ID' | 'duplicate' | 'nothing changed' | 'saved';
  const empty = { tankers: [], drivers: [], stock: [] };
  const body = (over: Partial<SaveResourcesRequest> = {}): SaveResourcesRequest => ({
    ...empty,
    ...over,
  });
  /** T-01 (active, available in the latest version) has not returned from a trip of 01 Nov. */
  const openTrips = [{ tanker_id: 'T-01', route_id: 'R-0011', delivery_day: '2026-11-01' }];

  /** The refusal's meaning, from the error the service threw (code, then the rule). */
  function refusal(e: VenziniError): Outcome {
    if (e.code === 'ERR-VAL-04') return 'day locked';
    if (e.params.field === 'Resources') return 'nothing changed';
    return e.params.rule === 'must appear only once' ? 'duplicate' : 'unknown ID';
  }

  async function save(latest: ResourceVersionRecord | null, request: SaveResourcesRequest) {
    const { svc, repo, reference } = service(latest);
    // Realistic fakes: only active masters, open trips only of the tankers asked for.
    reference.tankers.mockImplementation(async (f: { status?: string } = {}) =>
      tankers.filter((t) => !f.status || t.status === f.status),
    );
    repo.openTrips.mockImplementation(async (ids: string[]) =>
      openTrips.filter((t) => ids.includes(t.tanker_id)),
    );
    try {
      const r = await svc.save('2026-11-03', request, actor);
      expect(repo.createVersion).toHaveBeenCalledOnce();
      return { outcome: 'saved' as Outcome, warnings: r.warnings.length };
    } catch (e) {
      if (!(e instanceof VenziniError)) throw e;
      expect(repo.createVersion).not.toHaveBeenCalled();
      return { outcome: refusal(e), warnings: 0 };
    }
  }

  const t01 = (available: boolean) => body({ tankers: [{ tanker_id: 'T-01', available }] });
  const d01 = body({ drivers: [{ driver_id: 'D-01', available: true }] });
  const rows: [string, ResourceVersionRecord | null, SaveResourcesRequest, Outcome, number][] = [
    [
      'R1 unknown ID',
      version(),
      body({ tankers: [{ tanker_id: 'T-99', available: true }] }),
      'unknown ID',
      0,
    ],
    [
      'R2 duplicate',
      version(),
      body({
        drivers: [
          { driver_id: 'D-01', available: true },
          { driver_id: 'D-01', available: false },
        ],
      }),
      'duplicate',
      0,
    ],
    ['R3 nothing changed', version(), t01(true), 'nothing changed', 0],
    ['R4 changed, no open trip', version(), t01(false), 'saved', 0],
    ['R5 changed, available tanker with an open trip', version(), d01, 'saved', 1],
    ['R6 first save, empty lists', null, body(), 'saved', 0],
    ['R7 first save, tanker with an open trip available', null, t01(true), 'saved', 1],
    [
      'R8 inactive ID',
      version(),
      body({ tankers: [{ tanker_id: 'T-02', available: true }] }),
      'unknown ID',
      0,
    ],
    [
      'R9 changed, tanker with an open trip left unavailable',
      version({ tankers: [{ tanker_id: 'T-01', available: false }] }),
      body({ stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'P95', stock_l: 1 }] }),
      'saved',
      0,
    ],
    ['R10 day locked, valid change', version({ locked: true }), d01, 'day locked', 0],
    [
      'R11 day locked, unknown ID (the lock comes first)',
      version({ locked: true }),
      body({ tankers: [{ tanker_id: 'T-99', available: true }] }),
      'day locked',
      0,
    ],
  ];

  it.each(rows)('%s', async (_, latest, request, outcome, warnings) => {
    expect(await save(latest, request)).toEqual({ outcome, warnings });
  });
});
