import { formatMessage } from '@venzini/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  ApiError,
  loginPath,
  markSession,
  request,
  SESSION_EXPIRED_EVENT,
  setApiRecovery,
  TIMEOUT_READ_MESSAGE,
  TIMEOUT_WRITE_MESSAGE,
  TOO_LARGE_MESSAGE,
  UNREACHABLE_CODE,
  UNREACHABLE_MESSAGE,
  UNREADABLE_CODE,
} from './client';

const apiAnswer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-Correlation-Id': 'c-1' },
  });
const notFromApi = () => new Response('Not found', { status: 404 }); // e.g. the web server

afterEach(() => {
  vi.restoreAllMocks();
  setApiRecovery(null);
  markSession(null);
});

describe('API client (SDD 6.2)', () => {
  it('shows the API error message of a Venzini error body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      apiAnswer(409, { error: { code: 'ERR-API-03', message: formatMessage('ERR-API-03') } }),
    );
    await expect(request('GET', '/plans/PL-1')).rejects.toMatchObject({ code: 'ERR-API-03' });
  });

  it('never uses the plan-edit wording (ERR-SYS-01) when the API was not reached', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(notFromApi());
    const err = await request('GET', '/network').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe(UNREACHABLE_CODE);
    expect((err as ApiError).message).toBe(UNREACHABLE_MESSAGE);
    expect((err as ApiError).message).not.toBe(formatMessage('ERR-SYS-01'));
  });

  it('repairs the connection once and retries when the API was not reached', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(notFromApi())
      .mockResolvedValueOnce(apiAnswer(200, { status: 'ok' }));
    const repair = vi.fn(async () => {});
    setApiRecovery(repair);
    await expect(request('GET', '/health')).resolves.toEqual({ status: 'ok' });
    expect(repair).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('shares one repair between requests failing together', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => notFromApi());
    const repair = vi.fn(() => new Promise<void>((r) => setTimeout(r, 10)));
    setApiRecovery(repair);
    await Promise.allSettled([request('GET', '/a'), request('GET', '/b')]);
    expect(repair).toHaveBeenCalledTimes(1);
  });

  it('says that a change may have been saved when no answer came in time', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('late', 'TimeoutError'));
    await expect(request('GET', '/network')).rejects.toThrow(TIMEOUT_READ_MESSAGE);
    await expect(request('POST', '/plans', { body: {} })).rejects.toThrow(TIMEOUT_WRITE_MESSAGE);
  });

  it.each([
    [502, 'GET', UNREACHABLE_MESSAGE],
    [502, 'POST', UNREACHABLE_MESSAGE],
    [504, 'GET', TIMEOUT_READ_MESSAGE],
    [504, 'POST', TIMEOUT_WRITE_MESSAGE],
    [413, 'POST', TOO_LARGE_MESSAGE],
  ] as const)(
    'says what an answer %i of the proxy means for a %s',
    async (status, method, text) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html></html>', { status }));
      await expect(request(method, '/plans')).rejects.toMatchObject({ status, message: text });
    },
  );

  it('sends the same change once while it is on its way (double click)', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => apiAnswer(200, { ok: true }));
    const body = { decision: 'approve' };
    const twice = [request('POST', '/d', { body }), request('POST', '/d', { body })];
    expect(await Promise.all(twice)).toEqual([{ ok: true }, { ok: true }]);
    expect(fetch).toHaveBeenCalledTimes(1);
    await request('POST', '/d', { body }); // the first one has ended: a new request
    await Promise.all([request('POST', '/d', { body }), request('POST', '/d', { body: {} })]);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('names an answer that the page cannot read, instead of failing later', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(apiAnswer(200, { n: 'x' }));
    await expect(
      request('GET', '/n', { schema: z.object({ n: z.number() }) }),
    ).rejects.toMatchObject({ code: UNREADABLE_CODE });
  });

  it('announces an ended session once, and only when there was one', async () => {
    const expired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      apiAnswer(401, { error: { code: 'ERR-AUTH-05', message: 'x' } }),
    );
    await request('GET', '/me').catch(() => undefined);
    expect(expired).not.toHaveBeenCalled();
    expect(loginPath('/planner?day=1')).toBe('/login?next=%2Fplanner%3Fday%3D1');
    markSession('u-1');
    await Promise.allSettled([request('GET', '/a'), request('GET', '/b')]);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(loginPath('/')).toBe('/login?expired=1&next=%2F');
    window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  });
});
