import { Injectable } from '@nestjs/common';
import {
  type CreateStationRequest,
  formatMessage,
  Station,
  StationList,
  type Tank,
  type TankInput,
  type UpdateStationRequest,
} from '@venzini/contracts';
import { PinoLogger } from 'nestjs-pino';
import { Clock } from '../core/clock/clock';
import { VenziniError } from '../core/errors/venzini-error';
import { isDuplicate } from '../core/prisma/prisma.service';
import type { SessionUser } from '../core/security/session-user';
import { DistanceMatrixService, type RebuildResult } from '../data/distance-matrix.service';
import type { Prisma } from '../generated/prisma/client';
import { AdminChangeLog, type StationChangeEvent, type StationValues } from './admin-change-log';
import { type StationFieldChanges, StationRepository } from './station.repository';

const FIELDS = [
  'name',
  'latitude',
  'longitude',
  'region',
  'window_open',
  'window_close',
  'status',
] as const;

/** Coordinates are stored as numeric(9,6) (TBL-06), so they are compared and logged at 6 decimals. */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** One tank of a PATCH that adds or changes something. */
interface TankWrite {
  tank: TankInput;
  /** True when the level is new or different: its reading time is set to now. */
  levelChanged: boolean;
}

/** What a PATCH really changes, compared with the stored station. */
interface StationDiff {
  before: StationValues;
  after: StationValues;
  fields: StationFieldChanges;
  tanks: TankWrite[];
}

/** The result of a change inside its transaction, logged only after the commit. */
interface Saved {
  station: Station;
  before: StationValues | null;
  after: StationValues;
  distances: RebuildResult | null;
}

const sameTank = (a: Tank, b: TankInput) =>
  a.capacity_l === b.capacity_l &&
  a.safety_stock_l === b.safety_stock_l &&
  a.current_level_l === b.current_level_l;

/**
 * The fields and tanks that differ from the stored station. Listed tanks are added or updated; tanks
 * left out stay as they are (tanks are referenced by sales history and forecasts and are never deleted).
 */
export function diffOf(current: Station, body: UpdateStationRequest): StationDiff {
  const diff: StationDiff = { before: {}, after: {}, fields: {}, tanks: [] };
  diffFields(current, body, diff);
  diffTanks(current, body.tanks ?? [], diff);
  return diff;
}

function diffFields(current: Station, body: UpdateStationRequest, diff: StationDiff): void {
  for (const key of FIELDS) {
    const raw = body[key];
    if (raw === undefined) continue;
    const value = key === 'latitude' || key === 'longitude' ? round6(raw as number) : raw;
    if (value === current[key]) continue;
    Object.assign(diff.before, { [key]: current[key] });
    Object.assign(diff.after, { [key]: value });
    Object.assign(diff.fields, { [key]: value });
  }
}

function diffTanks(current: Station, tanks: TankInput[], diff: StationDiff): void {
  const before: Tank[] = [];
  const after: Tank[] = [];
  for (const tank of tanks) {
    const stored = current.tanks.find((t) => t.fuel_type_id === tank.fuel_type_id);
    if (stored && sameTank(stored, tank)) continue;
    if (stored) before.push(stored);
    after.push(tank);
    diff.tanks.push({ tank, levelChanged: stored?.current_level_l !== tank.current_level_l });
  }
  if (before.length > 0) diff.before.tanks = before;
  if (after.length > 0) diff.after.tanks = after;
}

/** A move or a status change changes the distance matrix (ALG-09, P3-T7 decision 1). */
function needsRebuild(fields: StationFieldChanges): boolean {
  return (
    fields.latitude !== undefined || fields.longitude !== undefined || fields.status !== undefined
  );
}

/**
 * StationService (MOD-ADMIN, SDD 5.2, FR-06, UC-11): managers and admins list, create and edit
 * stations (D-15). Stations are never deleted, only deactivated (SRS 8.5). A new, moved, deactivated or
 * reactivated station rebuilds the distance matrix and the serving warehouses (ALG-09, BR-17) in the same
 * transaction; the cached matrix is cleared only after the commit. Every change is written to OBS-L4
 * with before and after values.
 */
@Injectable()
export class StationService {
  constructor(
    private readonly stations: StationRepository,
    private readonly distances: DistanceMatrixService,
    private readonly clock: Clock,
    private readonly changes: AdminChangeLog,
    private readonly logger: PinoLogger,
  ) {
    logger.setContext('StationService');
  }

  /** SDD 5.6.1 Lists: one page by station ID, with the total; optionally one status. */
  async list(
    status: Station['status'] | undefined,
    page: number,
    pageSize: number,
  ): Promise<StationList> {
    const { items, total } = await this.stations.list(status, page, pageSize);
    return StationList.parse({ items, page, page_size: pageSize, total });
  }

  /** A new active station with its tanks; its ID must be new (ERR-VAL-03). */
  async create(actor: SessionUser, body: CreateStationRequest): Promise<Station> {
    let saved: Saved;
    try {
      saved = await this.stations.inChangeTransaction(async (tx) => {
        if (await this.stations.find(body.station_id, tx)) throw duplicate();
        await this.checkFuelTypes(body.tanks, tx);
        await this.stations.create(body, this.clock.now(), tx);
        const distances = await this.distances.rebuild(tx);
        const station = await this.mustFind(body.station_id, tx);
        const { station_id: _id, tanks, ...fields } = station;
        return { station, before: null, after: { ...fields, tanks }, distances };
      });
    } catch (error) {
      if (isDuplicate(error)) throw duplicate();
      throw error;
    }
    return this.afterCommit(actor, 'station.created', saved);
  }

  /**
   * Edits a station: any subset of its fields, its status and its tanks. The delivery window is checked
   * against the stored opening or closing time when only one of them is sent.
   */
  async update(actor: SessionUser, id: string, body: UpdateStationRequest): Promise<Station> {
    const saved = await this.stations.inChangeTransaction(async (tx): Promise<Saved> => {
      const current = await this.stations.find(id, tx);
      if (!current) throw new VenziniError('ERR-API-01');
      const open = body.window_open ?? current.window_open;
      const close = body.window_close ?? current.window_close;
      if (open >= close) {
        throw new VenziniError(
          'ERR-VAL-02',
          { field: 'Window close', rule: 'must be after the opening time' },
          { field: 'window_close' },
        );
      }
      if (body.tanks) await this.checkFuelTypes(body.tanks, tx);
      const diff = diffOf(current, body);
      if (Object.keys(diff.fields).length === 0 && diff.tanks.length === 0) {
        return { station: current, before: {}, after: {}, distances: null };
      }
      await this.stations.updateFields(id, diff.fields, tx);
      const now = this.clock.now();
      // In order on purpose: one transaction (one connection) runs its statements one at a time anyway.
      for (const { tank, levelChanged } of diff.tanks) {
        await this.stations.upsertTank(id, tank, now, tx, levelChanged);
      }
      const distances = needsRebuild(diff.fields) ? await this.distances.rebuild(tx) : null;
      return {
        station: await this.mustFind(id, tx),
        before: diff.before,
        after: diff.after,
        distances,
      };
    });
    if (Object.keys(saved.after).length === 0) return saved.station;
    return this.afterCommit(actor, 'station.updated', saved);
  }

  /** After the commit: clear the cached matrix, then log (OBS-L4, and ERR-DATA-02 when unreachable). */
  private afterCommit(
    actor: SessionUser,
    event: StationChangeEvent,
    { station, before, after, distances }: Saved,
  ): Station {
    if (distances) this.distances.invalidate();
    const own = distances?.serving.find((c) => c.station_id === station.station_id);
    const others = distances?.serving.filter((c) => c.station_id !== station.station_id) ?? [];
    const values = { before, after };
    if (own && event === 'station.updated') {
      values.before = { ...before, serving_warehouse_id: own.before };
      values.after = { ...after, serving_warehouse_id: own.after };
    }
    this.changes.writeStation(event, {
      actor_id: actor.id,
      actor_role: actor.role,
      station_id: station.station_id,
      ...values,
      ...(distances
        ? { distances: { rows: distances.rows, unreachable: distances.unreachable } }
        : {}),
      serving_warehouse_changes: others,
    });
    if (station.status === 'active' && station.serving_warehouse_id === null) {
      // Saved, but planning leaves it out until it has distances (SDD API-05, IF-DIST).
      this.logger.warn(
        { code: 'ERR-DATA-02', station_id: station.station_id },
        formatMessage('ERR-DATA-02', { station: station.station_id }),
      );
    }
    return Station.parse(station);
  }

  /** Every tank's fuel type must exist (TBL-04); the error names the tank. */
  private async checkFuelTypes(tanks: TankInput[], tx: Prisma.TransactionClient): Promise<void> {
    const known = await this.stations.fuelTypeIds(tx);
    const i = tanks.findIndex((t) => !known.has(t.fuel_type_id));
    if (i >= 0) {
      throw new VenziniError(
        'ERR-VAL-02',
        { field: 'Fuel type ID', rule: 'must be a known fuel type' },
        { field: `tanks[${i}].fuel_type_id` },
      );
    }
  }

  private async mustFind(id: string, tx: Prisma.TransactionClient): Promise<Station> {
    const station = await this.stations.find(id, tx);
    if (!station) throw new Error(`Station ${id} vanished inside its own transaction`);
    return station;
  }
}

function duplicate(): VenziniError {
  return new VenziniError('ERR-VAL-03', { item: 'station ID' }, { field: 'station_id' });
}
