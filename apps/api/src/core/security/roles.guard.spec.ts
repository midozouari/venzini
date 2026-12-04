// RolesGuard (SDD 6.1.1): decision table, access × role → allowed or 403 ERR-AUTH-04, default deny.
import { Reflector } from '@nestjs/core';
import type { Access, Role } from '@venzini/contracts';
import { describe, expect, it } from 'vitest';
import { httpContext } from '../../testing/http-context';
import { RecordingSecurityLog } from '../../testing/recording-security-log';
import { Roles } from './roles.decorator';
import { isAllowed, RolesGuard } from './roles.guard';
import { setSessionUser } from './session-user';

describe('isAllowed: decision table', () => {
  const roles: (Role | null)[] = [null, 'manager', 'dispatcher', 'admin'];
  it.each<[string, Access | undefined, boolean[]]>([
    ['no access (default deny)', undefined, [false, false, false, false]],
    ['public', 'public', [true, true, true, true]],
    ['admin only', ['admin'], [false, false, false, true]],
    ['manager and dispatcher', ['manager', 'dispatcher'], [false, true, true, false]],
  ])('%s', (_, access, expected) => {
    expect(roles.map((role) => isAllowed(access, role))).toEqual(expected);
  });
});

describe('RolesGuard', () => {
  class Controller {
    @Roles('API-04')
    users() {}
    unmarked() {}
  }
  const guard = (log: RecordingSecurityLog) => new RolesGuard(new Reflector(), log);
  function request(role: Role) {
    const req = { method: 'GET', headers: {}, originalUrl: '/api/v1/users' };
    setSessionUser(req, { id: 'u-1', fullName: 'U', role, sessionId: 's-1' });
    return req;
  }

  it('lets an admin call an admin endpoint (@Roles reads ENDPOINT_ACCESS)', () => {
    const log = new RecordingSecurityLog();
    const ctx = httpContext(request('admin'), Controller.prototype.users, Controller);
    expect(guard(log).canActivate(ctx)).toBe(true);
    expect(log.events).toEqual([]);
  });

  it('refuses a manager: ERR-AUTH-04 and access.forbidden', () => {
    const log = new RecordingSecurityLog();
    const ctx = httpContext(request('manager'), Controller.prototype.users, Controller);
    expect(() => guard(log).canActivate(ctx)).toThrow(
      expect.objectContaining({ code: 'ERR-AUTH-04' }),
    );
    expect(log.events).toEqual([
      {
        level: 'warn',
        event: 'access.forbidden',
        fields: { user_id: 'u-1', role: 'manager', method: 'GET', route: '/api/v1/users' },
      },
    ]);
  });

  it('refuses every role on a route without @Roles', () => {
    for (const role of ['manager', 'dispatcher', 'admin'] as const) {
      const ctx = httpContext(request(role), Controller.prototype.unmarked, Controller);
      expect(() => guard(new RecordingSecurityLog()).canActivate(ctx)).toThrow();
    }
  });

  it('refuses a protected route reached without a session user', () => {
    const log = new RecordingSecurityLog();
    const req = { method: 'GET', headers: {}, originalUrl: '/api/v1/users' };
    expect(() =>
      guard(log).canActivate(httpContext(req, Controller.prototype.users, Controller)),
    ).toThrow();
    expect(log.events[0]?.fields).toMatchObject({ user_id: null, role: null });
  });
});
