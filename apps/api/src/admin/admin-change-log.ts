import { Injectable } from '@nestjs/common';
import type { Role, Station, Tank, User } from '@venzini/contracts';
import { PinoLogger } from 'nestjs-pino';

/** The admin change events of OBS-L4 (SDD 6.3): accounts (API-04) and stations (API-05). */
export type AdminChangeEvent = 'user.created' | 'user.updated';
export type StationChangeEvent = 'station.created' | 'station.updated';

/**
 * The account values an OBS-L4 line may show before and after a change. Never the password or its hash
 * (SDD API-04, NFR-25): a new password shows only as `password_changed: true`.
 */
export interface UserValues {
  full_name?: string;
  login?: string;
  role?: Role;
  status?: User['status'];
  password_changed?: true;
}

const ALLOWED_VALUES = new Set<string>([
  'full_name',
  'login',
  'role',
  'status',
  'password_changed',
]);

/** The station values an OBS-L4 line may show before and after a change (API-05). */
export interface StationValues {
  name?: string;
  latitude?: number;
  longitude?: number;
  region?: string;
  window_open?: string;
  window_close?: string;
  status?: Station['status'];
  serving_warehouse_id?: string | null;
  /** Only the tanks that were added or changed. */
  tanks?: Tank[];
}

const STATION_VALUES = new Set<string>([
  'name',
  'latitude',
  'longitude',
  'region',
  'window_open',
  'window_close',
  'status',
  'serving_warehouse_id',
  'tanks',
]);

function pick(
  values: UserValues | StationValues | null,
  allowed: Set<string>,
): Record<string, unknown> | null {
  if (values === null) return null;
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => allowed.has(key) && value !== undefined),
  );
}

/** Keeps the allowed values only, so a password or hash passed by mistake never reaches the log. */
export function safeValues(values: UserValues | null): Record<string, unknown> | null {
  return pick(values, ALLOWED_VALUES);
}

export interface AdminChange {
  /** The admin who made the change. */
  actor_id: string;
  actor_role: Role;
  /** The account that changed. */
  user_id: string;
  /** null for a new account. */
  before: UserValues | null;
  after: UserValues;
}

export interface StationChange {
  actor_id: string;
  actor_role: Role;
  station_id: string;
  /** null for a new station. */
  before: StationValues | null;
  after: StationValues;
  /** The ALG-09 rebuild of this change, when there was one. */
  distances?: { rows: number; unreachable: string[] };
  /** Other stations whose serving warehouse (BR-17) changed with the rebuild. */
  serving_warehouse_changes?: { station_id: string; before: string | null; after: string | null }[];
}

/**
 * The admin change log (OBS-L4, SDD 6.3): one JSON line per change with `log: 'OBS-L4'`, the event, who
 * made it, the account or station, and only the values that changed, before and after. The correlation ID is bound by
 * pino-http.
 */
@Injectable()
export class AdminChangeLog {
  constructor(private readonly logger: PinoLogger) {
    logger.setContext('AdminChange');
  }

  write(event: AdminChangeEvent, change: AdminChange): void {
    this.logger.info(
      {
        log: 'OBS-L4',
        event,
        actor_id: change.actor_id,
        actor_role: change.actor_role,
        user_id: change.user_id,
        before: safeValues(change.before),
        after: safeValues(change.after),
      },
      event,
    );
  }

  writeStation(event: StationChangeEvent, change: StationChange): void {
    this.logger.info(
      {
        log: 'OBS-L4',
        event,
        actor_id: change.actor_id,
        actor_role: change.actor_role,
        station_id: change.station_id,
        before: pick(change.before, STATION_VALUES),
        after: pick(change.after, STATION_VALUES),
        ...(change.distances ? { distances: change.distances } : {}),
        ...(change.serving_warehouse_changes?.length
          ? { serving_warehouse_changes: change.serving_warehouse_changes }
          : {}),
      },
      event,
    );
  }
}
