// CsrfGuard (SDD 5.6.1): decision table, method × X-Requested-With → passes or 403 ERR-AUTH-06.
import { describe, expect, it } from 'vitest';
import { httpContext } from '../../testing/http-context';
import { RecordingSecurityLog } from '../../testing/recording-security-log';
import { CsrfGuard, passesCsrfCheck } from './csrf.guard';

describe('passesCsrfCheck: decision table', () => {
  const headers: [string, string | string[] | undefined, boolean][] = [
    ['missing', undefined, false],
    ['venzini', 'venzini', true],
    ['Venzini', 'Venzini', false],
    ['XMLHttpRequest', 'XMLHttpRequest', false],
    ['sent twice', ['venzini', 'venzini'], false],
  ];
  it.each(headers)('GET, HEAD, OPTIONS with %s → passes', (_, header) => {
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) {
      expect(passesCsrfCheck(method, header)).toBe(true);
    }
  });
  it.each(headers)('POST, PUT, PATCH, DELETE with %s → %s', (_, header, passes) => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
      expect(passesCsrfCheck(method, header)).toBe(passes);
    }
  });
});

describe('CsrfGuard', () => {
  it('passes a POST with the header and writes nothing', () => {
    const log = new RecordingSecurityLog();
    const req = { method: 'POST', headers: { 'x-requested-with': 'venzini' } };
    expect(new CsrfGuard(log).canActivate(httpContext(req))).toBe(true);
    expect(log.events).toEqual([]);
  });

  it('refuses a POST without it: ERR-AUTH-06 and csrf.refused', () => {
    const log = new RecordingSecurityLog();
    const req = { method: 'POST', headers: {}, ip: '10.0.0.7', originalUrl: '/api/v1/x?q=1' };
    expect(() => new CsrfGuard(log).canActivate(httpContext(req))).toThrow(
      expect.objectContaining({ code: 'ERR-AUTH-06' }),
    );
    expect(log.events).toEqual([
      {
        level: 'warn',
        event: 'csrf.refused',
        fields: { user_id: null, method: 'POST', route: '/api/v1/x', ip: '10.0.0.7' },
      },
    ]);
  });

  it('a request without a method counts as a GET; without an address the log says null', () => {
    const log = new RecordingSecurityLog();
    expect(new CsrfGuard(log).canActivate(httpContext({ headers: {} }))).toBe(true);
    const post = { method: 'POST', headers: {}, originalUrl: '/api/v1/x' };
    expect(() => new CsrfGuard(log).canActivate(httpContext(post))).toThrow();
    expect(log.events[0]?.fields).toMatchObject({ ip: null });
  });
});
