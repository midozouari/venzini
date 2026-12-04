// P3-T7 StationService and the OBS-L4 station line, without a database (FR-06, BR-17, SDD 6.3):
// - equivalence partitioning: what counts as a change (diffOf: fields, coordinates at 6 decimals,
//   added / changed / unchanged tanks), the allowed OBS-L4 station values;
// - decision table: which change rebuilds the distance matrix (move, status) and which does not;
// - gray box: the cached matrix is cleared only after the transaction, never when it fails; a station
//   that no warehouse reaches is saved and flagged ERR-DATA-02; other stations' serving changes are
//   logged in the same OBS-L4 line.
import type { Station, UpdateStationRequest } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import type { DistanceMatrixService, RebuildResult } from '../data/distance-matrix.service';
import { FixedClock } from '../testing/fixed-clock';
import { AdminChangeLog, type StationChange } from './admin-change-log';
import type { StationFieldChanges, StationRepository } from './station.repository';
import { diffOf, StationService } from './station.service';

const actor = { id: 'admin-id', fullName: 'Nadia A.', role: 'admin' as const, sessionId: 'sid' };

const stored = (over: Partial<Station> = {}): Station => ({
  station_id: 'ST021',
  name: 'Lac 2 Centre',
  latitude: 36.8421,
  longitude: 10.2731,
  region: 'Tunis North',
  window_open: '06:00',
  window_close: '18:00',
  serving_warehouse_id: 'WH-RIV',
  status: 'active',
  tanks: [{ fuel_type_id: 'P95', capacity_l: 30000, safety_stock_l: 6000, current_level_l: 14200 }],
  ...over,
});

class RecordingChangeLog extends AdminChangeLog {
  readonly lines: { event: string; change: StationChange }[] = [];
  constructor() {
    super({ setContext: () => undefined } as never);
  }
  override writeStation(event: 'station.created' | 'station.updated', change: StationChange) {
    this.lines.push({ event, change });
  }
}

/** A service over one stored station; `events` records the order of transaction, rebuild and cache. */
function setup(opts: {
  station?: Station | null;
  rebuild?: Partial<RebuildResult>;
  fail?: boolean;
}) {
  const events: string[] = [];
  const warnings: unknown[] = [];
  let current = opts.station === undefined ? stored() : opts.station;
  const repo = {
    inChangeTransaction: async (work: (tx: never) => Promise<unknown>) => {
      events.push('begin');
      const result = await work({} as never);
      if (opts.fail) {
        events.push('rollback');
        throw new Error('commit failed');
      }
      events.push('commit');
      return result;
    },
    find: async () => current,
    fuelTypeIds: async () => new Set(['P95', 'DIESEL']),
    updateFields: async (_id: string, fields: StationFieldChanges) => {
      events.push(`fields:${Object.keys(fields).join(',')}`);
      current = { ...current!, ...fields };
    },
    upsertTank: async () => events.push('tank'),
    create: async () => {
      events.push('create');
      current = stored({ serving_warehouse_id: null });
    },
  } as unknown as StationRepository;
  const distances = {
    rebuild: async () => {
      events.push('rebuild');
      const result = { rows: 552, unreachable: [], serving: [], ...opts.rebuild };
      const own = result.serving.find((c) => c.station_id === current?.station_id);
      if (own) current = { ...current!, serving_warehouse_id: own.after };
      return result;
    },
    invalidate: () => events.push('invalidate'),
  } as unknown as DistanceMatrixService;
  const changes = new RecordingChangeLog();
  const logger = {
    setContext: () => undefined,
    warn: (...args: unknown[]) => warnings.push(args),
  } as never;
  const service = new StationService(
    repo,
    distances,
    new FixedClock('2026-11-02T07:00:00Z'),
    changes,
    logger,
  );
  return { service, events, changes, warnings };
}

describe('Equivalence partitioning: diffOf', () => {
  it('keeps only the fields that differ', () => {
    const diff = diffOf(stored(), { name: 'Lac 2 Centre', region: 'Tunis South' });
    expect(diff).toEqual({
      before: { region: 'Tunis North' },
      after: { region: 'Tunis South' },
      fields: { region: 'Tunis South' },
      tanks: [],
    });
  });

  it('compares coordinates at 6 decimals, as stored (numeric 9,6)', () => {
    expect(diffOf(stored(), { latitude: 36.84210000004 }).fields).toEqual({});
    expect(diffOf(stored(), { latitude: 36.842101 }).fields).toEqual({ latitude: 36.842101 });
  });

  it('adds a new tank, changes a different one, skips an identical one', () => {
    const body: UpdateStationRequest = {
      tanks: [
        { fuel_type_id: 'P95', capacity_l: 30000, safety_stock_l: 6000, current_level_l: 14200 },
        { fuel_type_id: 'DIESEL', capacity_l: 40000, safety_stock_l: 8000, current_level_l: 22500 },
      ],
    };
    const diff = diffOf(stored(), body);
    expect(diff.tanks).toEqual([{ tank: body.tanks![1], levelChanged: true }]);
    expect(diff.before).toEqual({});
    expect(diff.after).toEqual({ tanks: [body.tanks![1]] });
  });

  it('a changed capacity with the same level keeps the level time (levelChanged false)', () => {
    const tank = {
      fuel_type_id: 'P95',
      capacity_l: 31000,
      safety_stock_l: 6000,
      current_level_l: 14200,
    };
    const diff = diffOf(stored(), { tanks: [tank] });
    expect(diff.tanks).toEqual([{ tank, levelChanged: false }]);
    expect(diff.before.tanks).toEqual([stored().tanks[0]]);
  });
});

describe('Decision table: which change rebuilds the distance matrix', () => {
  it.each([
    { change: 'name', body: { name: 'New name' }, rebuild: false },
    { change: 'region', body: { region: 'Ariana' }, rebuild: false },
    { change: 'window', body: { window_close: '19:00' }, rebuild: false },
    {
      change: 'tank',
      body: {
        tanks: [
          { fuel_type_id: 'P95', capacity_l: 30000, safety_stock_l: 6000, current_level_l: 1 },
        ],
      },
      rebuild: false,
    },
    { change: 'latitude', body: { latitude: 36.9 }, rebuild: true },
    { change: 'longitude', body: { longitude: 10.3 }, rebuild: true },
    { change: 'status', body: { status: 'inactive' as const }, rebuild: true },
  ])('$change → rebuild $rebuild', async ({ body, rebuild }) => {
    const { service, events } = setup({});
    await service.update(actor, 'ST021', body);
    expect(events.includes('rebuild')).toBe(rebuild);
    expect(events.includes('invalidate')).toBe(rebuild);
  });

  it('a PATCH that changes nothing writes nothing and logs nothing', async () => {
    const { service, events, changes } = setup({});
    await service.update(actor, 'ST021', { name: 'Lac 2 Centre' });
    expect(events).toEqual(['begin', 'commit']);
    expect(changes.lines).toEqual([]);
  });
});

describe('Gray box: cache, ERR-DATA-02 and OBS-L4', () => {
  it('clears the cached matrix only after the commit', async () => {
    const { service, events } = setup({});
    await service.update(actor, 'ST021', { latitude: 36.9 });
    expect(events).toEqual(['begin', 'fields:latitude', 'rebuild', 'commit', 'invalidate']);
  });

  it('never clears the cache or logs when the transaction fails', async () => {
    const { service, events, changes } = setup({ fail: true });
    await expect(service.update(actor, 'ST021', { latitude: 36.9 })).rejects.toThrow();
    expect(events).not.toContain('invalidate');
    expect(changes.lines).toEqual([]);
  });

  it('saves a station no warehouse reaches and flags it ERR-DATA-02', async () => {
    const { service, warnings } = setup({
      station: null,
      rebuild: { unreachable: ['ST021'] },
    });
    const station = await service.create(actor, {
      ...stored(),
      tanks: stored().tanks.map((t) => ({ ...t, current_level_l: t.current_level_l! })),
    } as never);
    expect(station.serving_warehouse_id).toBeNull();
    expect(warnings).toEqual([
      [
        { code: 'ERR-DATA-02', station_id: 'ST021' },
        'No distance data for ST021; it is left out of the plan.',
      ],
    ]);
  });

  it('logs its own serving change in before/after and the other stations apart', async () => {
    const { service, changes } = setup({
      rebuild: {
        serving: [
          { station_id: 'ST004', before: 'WH-RIV', after: 'WH-NOR' },
          { station_id: 'ST021', before: 'WH-RIV', after: 'WH-NOR' },
        ],
      },
    });
    await service.update(actor, 'ST021', { latitude: 37.1 });
    expect(changes.lines).toHaveLength(1);
    expect(changes.lines[0]).toEqual({
      event: 'station.updated',
      change: {
        actor_id: 'admin-id',
        actor_role: 'admin',
        station_id: 'ST021',
        before: { latitude: 36.8421, serving_warehouse_id: 'WH-RIV' },
        after: { latitude: 37.1, serving_warehouse_id: 'WH-NOR' },
        distances: { rows: 552, unreachable: [] },
        serving_warehouse_changes: [{ station_id: 'ST004', before: 'WH-RIV', after: 'WH-NOR' }],
      },
    });
  });

  it('an unknown station is ERR-API-01; an unknown fuel type names the tank', async () => {
    await expect(
      setup({ station: null }).service.update(actor, 'ST999', { name: 'x' }),
    ).rejects.toMatchObject({ code: 'ERR-API-01' });
    await expect(
      setup({}).service.update(actor, 'ST021', {
        tanks: [
          { fuel_type_id: 'P95', capacity_l: 1, safety_stock_l: 0, current_level_l: 0 },
          { fuel_type_id: 'LPG', capacity_l: 1, safety_stock_l: 0, current_level_l: 0 },
        ],
      }),
    ).rejects.toMatchObject({ code: 'ERR-VAL-02', field: 'tanks[1].fuel_type_id' });
  });
});

describe('OBS-L4 station line (AdminChangeLog.writeStation)', () => {
  it('writes only the allowed station values, and the serving changes when there are some', () => {
    const lines: unknown[] = [];
    const log = new AdminChangeLog({
      setContext: () => undefined,
      info: (obj: unknown) => lines.push(obj),
    } as never);
    log.writeStation('station.updated', {
      actor_id: 'a',
      actor_role: 'manager',
      station_id: 'ST021',
      before: { name: 'Old', password: 'never-logged' } as never,
      after: { name: 'New' },
      serving_warehouse_changes: [],
    });
    expect(lines).toEqual([
      {
        log: 'OBS-L4',
        event: 'station.updated',
        actor_id: 'a',
        actor_role: 'manager',
        station_id: 'ST021',
        before: { name: 'Old' },
        after: { name: 'New' },
      },
    ]);
  });
});
