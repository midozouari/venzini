import { Injectable } from '@nestjs/common';
import { Clock } from '../core/clock/clock';
import { SecurityLog } from '../core/security/security-log';

const MINUTE_MS = 60_000;

/** One failed login from an IP: when, and the typed login lowercased (in memory only, never logged). */
interface Failure {
  at: number;
  login: string;
}

interface IpState {
  failures: Failure[];
  failuresAlertAt: number | null;
  loginsAlertAt: number | null;
}

/**
 * Login alerts (SRS 14.4, 15.8; OBS-L3 at pino `fatal`, the Critical level of SDD 6.3), on sliding windows
 * of the injected Clock:
 * - alert.repeated_lockouts: 3 lockouts in 1 hour, any accounts (SRS 15.8);
 * - alert.ip_failures: 20 failed logins from one IP in 15 minutes;
 * - alert.ip_many_logins: 5 different logins failing from one IP in 15 minutes.
 * Each alert is written once per window (per IP for the IP alerts), then again once the window has passed
 * and the threshold is reached again. A failed login is ERR-AUTH-01 or a refusal because of a lock.
 *
 * The counts are in memory per API instance, like the rate limiter: right for the one instance of v1
 * (docs/security-checklist.md). Old entries are pruned, so memory stays bounded.
 */
@Injectable()
export class LoginAlerts {
  static readonly LOCKOUTS = { threshold: 3, windowMin: 60 };
  static readonly IP_FAILURES = { threshold: 20, windowMin: 15 };
  static readonly IP_LOGINS = { threshold: 5, windowMin: 15 };

  private lockouts: number[] = [];
  private lockoutsAlertAt: number | null = null;
  private readonly ips = new Map<string, IpState>();

  constructor(
    private readonly clock: Clock,
    private readonly security: SecurityLog,
  ) {}

  /** A lockout was stored (the 5th failure in 15 minutes). */
  recordLockout(): void {
    const now = this.clock.now().getTime();
    const { threshold, windowMin } = LoginAlerts.LOCKOUTS;
    this.lockouts = withinWindow(this.lockouts, now, windowMin);
    this.lockouts.push(now);
    if (this.lockouts.length >= threshold && canRepeat(this.lockoutsAlertAt, now, windowMin)) {
      this.lockoutsAlertAt = now;
      this.security.write('fatal', 'alert.repeated_lockouts', {
        count: this.lockouts.length,
        window_min: windowMin,
      });
    }
  }

  /** A failed login from an IP (no alert without an IP). */
  recordFailure(ip: string | undefined, login: string): void {
    if (!ip) return;
    const now = this.clock.now().getTime();
    this.prune(now);
    const state = this.ips.get(ip) ?? { failures: [], failuresAlertAt: null, loginsAlertAt: null };
    this.ips.set(ip, state);
    state.failures.push({ at: now, login: login.toLowerCase() });

    const failures = LoginAlerts.IP_FAILURES;
    if (
      state.failures.length >= failures.threshold &&
      canRepeat(state.failuresAlertAt, now, failures.windowMin)
    ) {
      state.failuresAlertAt = now;
      this.security.write('fatal', 'alert.ip_failures', {
        ip,
        count: state.failures.length,
        window_min: failures.windowMin,
      });
    }

    const logins = LoginAlerts.IP_LOGINS;
    const distinct = new Set(state.failures.map((f) => f.login)).size;
    if (distinct >= logins.threshold && canRepeat(state.loginsAlertAt, now, logins.windowMin)) {
      state.loginsAlertAt = now;
      this.security.write('fatal', 'alert.ip_many_logins', {
        ip,
        count: distinct,
        window_min: logins.windowMin,
      });
    }
  }

  /** How many IPs are tracked (for the tests of the pruning). */
  get trackedIps(): number {
    return this.ips.size;
  }

  /**
   * Drops failures older than 15 minutes, and IPs with none left. Nothing is lost: an IP alert is written
   * at the time of one of its failures, so once they have all left the window, so has the alert.
   */
  private prune(now: number): void {
    for (const [ip, state] of this.ips) {
      state.failures = withinWindow(state.failures, now, LoginAlerts.IP_FAILURES.windowMin);
      if (state.failures.length === 0) this.ips.delete(ip);
    }
  }
}

/** The entries still inside a window that ends now (an entry exactly windowMin old has left it). */
function withinWindow<T extends number | { at: number }>(
  entries: T[],
  now: number,
  windowMin: number,
): T[] {
  const start = now - windowMin * MINUTE_MS;
  return entries.filter((e) => (typeof e === 'number' ? e : e.at) > start);
}

/** An alert may be written again once a whole window has passed since the last one. */
function canRepeat(lastAlertAt: number | null, now: number, windowMin: number): boolean {
  return lastAlertAt === null || now - lastAlertAt >= windowMin * MINUTE_MS;
}
