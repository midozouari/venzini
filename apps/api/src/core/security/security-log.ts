import { Injectable } from '@nestjs/common';
import type { Role } from '@venzini/contracts';
import { PinoLogger } from 'nestjs-pino';

/** The security events of OBS-L3 (SDD 6.3, SRS 14.4, 15.8). */
export type SecurityEvent =
  | 'login.success'
  | 'login.failure'
  | 'login.lockout'
  | 'login.locked_refused'
  | 'access.forbidden'
  | 'csrf.refused'
  | 'session.expired'
  | 'session.refused'
  | 'logout'
  | 'user.role_changed'
  | 'user.deactivated'
  | 'user.reactivated'
  | 'user.password_reset'
  | 'alert.repeated_lockouts'
  | 'alert.ip_failures'
  | 'alert.ip_many_logins';

/**
 * The only fields a security line may carry. Never a password, token, cookie, session ID or the typed
 * login text (NFR-25): an account is named by user_id, an unknown login only by known_login: false.
 */
export interface SecurityFields {
  user_id?: string | null;
  known_login?: false;
  role?: Role | null;
  ip?: string | null;
  reason?: string;
  method?: string;
  route?: string;
  locked_until?: string;
  retry_after_min?: number;
  count?: number;
  window_min?: number;
  /** The account an admin changed (API-04); user_id is then the admin who made the change. */
  target_user_id?: string;
  from_role?: Role;
  to_role?: Role;
  revoked_sessions?: number;
}

const ALLOWED_FIELDS = new Set<string>([
  'user_id',
  'known_login',
  'role',
  'ip',
  'reason',
  'method',
  'route',
  'locked_until',
  'retry_after_min',
  'count',
  'window_min',
  'target_user_id',
  'from_role',
  'to_role',
  'revoked_sessions',
]);

export type SecurityLevel = 'info' | 'warn' | 'fatal';

/** Keeps the allowed fields only, so a field added by mistake never reaches the log. */
export function safeFields(fields: SecurityFields): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).filter(([key, value]) => ALLOWED_FIELDS.has(key) && value !== undefined),
  );
}

/**
 * The security log (OBS-L3, SDD 6.3): one JSON line per event with `log: 'OBS-L3'` and `event`; the
 * correlation ID is bound by pino-http. Alerts (SRS 14.4: Critical) are written at pino `fatal` with
 * `alert: true`.
 */
@Injectable()
export class SecurityLog {
  constructor(private readonly logger: PinoLogger) {
    logger.setContext('Security');
  }

  write(level: SecurityLevel, event: SecurityEvent, fields: SecurityFields = {}): void {
    const alert = level === 'fatal' ? { alert: true } : {};
    this.logger[level]({ log: 'OBS-L3', event, ...alert, ...safeFields(fields) }, event);
  }
}
