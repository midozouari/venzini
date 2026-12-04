import { Injectable } from '@nestjs/common';
import type { Role, User } from '@venzini/contracts';
import { PinoLogger } from 'nestjs-pino';

/** The admin change events of OBS-L4 (SDD 6.3). Stations (API-05) add theirs in their own phase. */
export type AdminChangeEvent = 'user.created' | 'user.updated';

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

/** Keeps the allowed values only, so a password or hash passed by mistake never reaches the log. */
export function safeValues(values: UserValues | null): Record<string, unknown> | null {
  if (values === null) return null;
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => ALLOWED_VALUES.has(key) && value !== undefined),
  );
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

/**
 * The admin change log (OBS-L4, SDD 6.3): one JSON line per change with `log: 'OBS-L4'`, the event, who
 * made it, the account, and only the values that changed, before and after. The correlation ID is bound by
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
}
