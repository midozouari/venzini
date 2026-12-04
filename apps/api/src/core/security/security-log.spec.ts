// SecurityLog (OBS-L3, NFR-25): the line format and the field filter, so a secret passed by mistake never
// reaches the log.
import { describe, expect, it } from 'vitest';
import type { PinoLogger } from 'nestjs-pino';
import { safeFields, type SecurityFields, SecurityLog } from './security-log';

describe('safeFields: equivalence partitioning', () => {
  it('keeps the allowed fields', () => {
    expect(
      safeFields({ user_id: 'u-1', role: 'admin', ip: '10.0.0.1', reason: 'idle', count: 3 }),
    ).toEqual({ user_id: 'u-1', role: 'admin', ip: '10.0.0.1', reason: 'idle', count: 3 });
  });

  it('keeps null but drops undefined', () => {
    expect(safeFields({ user_id: null, ip: undefined })).toEqual({ user_id: null });
  });

  it('drops anything else: password, token, cookie, session ID, typed login', () => {
    const leaky = {
      user_id: 'u-1',
      password: 'pw',
      token: 'a.b.c',
      cookie: 'vz_session=x',
      session_id: 's-1',
      sessionId: 's-1',
      login: 'typed-login',
    } as unknown as SecurityFields;
    expect(safeFields(leaky)).toEqual({ user_id: 'u-1' });
  });
});

describe('SecurityLog.write', () => {
  function capture() {
    const calls: { level: string; obj: unknown; msg: string }[] = [];
    const record = (level: string) => (obj: unknown, msg: string) =>
      calls.push({ level, obj, msg });
    const logger = {
      setContext: () => undefined,
      info: record('info'),
      warn: record('warn'),
      fatal: record('fatal'),
    } as unknown as PinoLogger;
    return { log: new SecurityLog(logger), calls };
  }

  it('writes log OBS-L3, the event and the filtered fields', () => {
    const { log, calls } = capture();
    log.write('warn', 'csrf.refused', { method: 'POST', token: 'x' } as SecurityFields);
    expect(calls).toEqual([
      {
        level: 'warn',
        obj: { log: 'OBS-L3', event: 'csrf.refused', method: 'POST' },
        msg: 'csrf.refused',
      },
    ]);
  });

  it('marks fatal lines as alerts', () => {
    const { log, calls } = capture();
    log.write('fatal', 'alert.ip_failures', { ip: '10.0.0.1', count: 20, window_min: 15 });
    expect(calls[0]).toMatchObject({
      level: 'fatal',
      obj: { log: 'OBS-L3', event: 'alert.ip_failures', alert: true, count: 20 },
    });
  });
});
