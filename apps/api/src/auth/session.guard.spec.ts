// SessionGuard without HTTP: the address is missing only when a request has no socket any more.
import type { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { httpContext } from '../testing/http-context';
import { RecordingSecurityLog } from '../testing/recording-security-log';
import { SessionGuard } from './session.guard';
import { SessionRefused, type SessionService } from './session.service';

describe('SessionGuard', () => {
  it('a refused request without an address is logged with ip null', async () => {
    const log = new RecordingSecurityLog();
    const reflector = { getAllAndOverride: () => undefined } as unknown as Reflector;
    const sessions = {
      authenticate: () => Promise.reject(new SessionRefused('missing')),
    } as unknown as SessionService;
    const req = { method: 'GET', headers: {}, originalUrl: '/api/v1/me' };
    await expect(
      new SessionGuard(reflector, sessions, log).canActivate(httpContext(req)),
    ).rejects.toMatchObject({ code: 'ERR-AUTH-05' });
    expect(log.events).toEqual([
      {
        level: 'info',
        event: 'session.refused',
        fields: { user_id: null, reason: 'missing', route: '/api/v1/me', ip: null },
      },
    ]);
  });
});
