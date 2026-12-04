// LoginAlerts (SRS 14.4, 15.8): boundary values of the three alerts on a FixedClock, no repeat inside a
// window, a new alert after it, and the pruning that keeps memory bounded.
import { beforeEach, describe, expect, it } from 'vitest';
import { FixedClock } from '../testing/fixed-clock';
import { RecordingSecurityLog } from '../testing/recording-security-log';
import { LoginAlerts } from './login-alerts';

const IP = '10.0.0.5';
let clock: FixedClock;
let log: RecordingSecurityLog;
let alerts: LoginAlerts;

beforeEach(() => {
  clock = new FixedClock('2026-11-03T08:00:00Z');
  log = new RecordingSecurityLog();
  alerts = new LoginAlerts(clock, log);
});

describe('alert.repeated_lockouts: 3 lockouts in 1 hour (boundary values)', () => {
  it('2 lockouts → no alert; the 3rd → one fatal alert', () => {
    alerts.recordLockout();
    clock.advance(30);
    alerts.recordLockout();
    expect(log.events).toEqual([]);
    clock.advance(29, 59);
    alerts.recordLockout();
    expect(log.events).toEqual([
      {
        level: 'fatal',
        event: 'alert.repeated_lockouts',
        fields: { count: 3, window_min: 60 },
      },
    ]);
  });

  it('a lockout exactly 60 minutes old has left the window', () => {
    alerts.recordLockout();
    clock.advance(30);
    alerts.recordLockout();
    clock.advance(30);
    alerts.recordLockout();
    expect(log.events).toEqual([]);
  });

  it('no repeat inside the hour, a new alert after it', () => {
    for (let i = 0; i < 3; i++) alerts.recordLockout();
    clock.advance(59, 59);
    alerts.recordLockout();
    expect(log.names).toEqual(['alert.repeated_lockouts']);
    clock.advance(0, 1);
    for (let i = 0; i < 3; i++) alerts.recordLockout();
    expect(log.names).toEqual(['alert.repeated_lockouts', 'alert.repeated_lockouts']);
  });
});

describe('alert.ip_failures: 20 failures from one IP in 15 minutes (boundary values)', () => {
  it('19 failures → no alert; the 20th → one fatal alert with the IP', () => {
    for (let i = 0; i < 19; i++) alerts.recordFailure(IP, 'sara.m');
    expect(log.events).toEqual([]);
    alerts.recordFailure(IP, 'sara.m');
    expect(log.events).toEqual([
      {
        level: 'fatal',
        event: 'alert.ip_failures',
        fields: { ip: IP, count: 20, window_min: 15 },
      },
    ]);
  });

  it('counted per IP: 19 from each of two IPs → no alert', () => {
    for (let i = 0; i < 19; i++) {
      alerts.recordFailure(IP, 'sara.m');
      alerts.recordFailure('10.0.0.6', 'sara.m');
    }
    expect(log.events).toEqual([]);
  });

  it('failures older than 15 minutes do not count', () => {
    for (let i = 0; i < 10; i++) alerts.recordFailure(IP, 'sara.m');
    clock.advance(15);
    for (let i = 0; i < 10; i++) alerts.recordFailure(IP, 'sara.m');
    expect(log.events).toEqual([]);
  });

  it('no repeat inside the window, a new alert after it', () => {
    for (let i = 0; i < 25; i++) alerts.recordFailure(IP, 'sara.m');
    expect(log.names).toEqual(['alert.ip_failures']);
    clock.advance(15);
    for (let i = 0; i < 20; i++) alerts.recordFailure(IP, 'sara.m');
    expect(log.names).toEqual(['alert.ip_failures', 'alert.ip_failures']);
  });

  it('no IP → nothing is tracked', () => {
    for (let i = 0; i < 25; i++) alerts.recordFailure(undefined, 'sara.m');
    expect(log.events).toEqual([]);
    expect(alerts.trackedIps).toBe(0);
  });
});

describe('alert.ip_many_logins: 5 different logins from one IP in 15 minutes (boundary values)', () => {
  it('4 different logins → no alert; the 5th → one fatal alert', () => {
    for (const login of ['a.a', 'b.b', 'c.c', 'd.d']) alerts.recordFailure(IP, login);
    expect(log.events).toEqual([]);
    alerts.recordFailure(IP, 'e.e');
    expect(log.events).toEqual([
      {
        level: 'fatal',
        event: 'alert.ip_many_logins',
        fields: { ip: IP, count: 5, window_min: 15 },
      },
    ]);
  });

  it('logins are compared lowercased: SARA.M and sara.m are one login', () => {
    for (const login of ['a.a', 'b.b', 'c.c', 'sara.m', 'SARA.M']) alerts.recordFailure(IP, login);
    expect(log.events).toEqual([]);
  });

  it('no repeat inside the window; the typed logins are never written', () => {
    for (const login of ['a.a', 'b.b', 'c.c', 'd.d', 'e.e', 'f.f']) alerts.recordFailure(IP, login);
    expect(log.names).toEqual(['alert.ip_many_logins']);
    expect(JSON.stringify(log.events)).not.toMatch(/a\.a|e\.e/);
  });
});

describe('memory stays bounded', () => {
  it('an IP with nothing left in its window is forgotten', () => {
    alerts.recordFailure(IP, 'sara.m');
    expect(alerts.trackedIps).toBe(1);
    clock.advance(15);
    alerts.recordFailure('10.0.0.6', 'sara.m');
    expect(alerts.trackedIps).toBe(1);
  });

  it('an IP is kept while a failure is in its window (14:59), then forgotten, alert or not', () => {
    for (let i = 0; i < 20; i++) alerts.recordFailure(IP, 'sara.m');
    clock.advance(14, 59);
    alerts.recordFailure('10.0.0.6', 'sara.m');
    expect(alerts.trackedIps).toBe(2);
    clock.advance(0, 1);
    alerts.recordFailure('10.0.0.6', 'sara.m');
    expect(alerts.trackedIps).toBe(1);
  });
});
