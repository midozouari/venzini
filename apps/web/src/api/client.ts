// The one place that talks to /api/v1 (SDD 5.2.3). In the product the real API answers; in the demo the
// mock service worker does (SDD 7.1), with no change here.
import {
  API_BASE_PATH,
  CORRELATION_HEADER,
  CSRF_HEADER,
  CSRF_VALUE,
  ErrorBody,
} from '@venzini/contracts';
import type { z } from 'zod';
import { sessionMark, setSessionMark } from './session-mark';

/** A failed request, with the SRS 14.2 message to show next to the field or action (SDD 6.2). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
    readonly details?: Record<string, unknown>,
    readonly correlationId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const SESSION_EXPIRED_EVENT = 'vz:session-expired';

/** Several requests may fail together when a session ends: it is announced once. */
let announced = false;
/** The logged-in account, or null after a logout. */
export const markSession = (userId: string | null) => {
  announced = false;
  setSessionMark(userId);
};

/** The login page, to come back to `next` after it; it says so when a session has expired. */
export const loginPath = (next: string) =>
  `/login?${sessionMark() ? 'expired=1&' : ''}next=${encodeURIComponent(next)}`;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Shown when a request never reached the Venzini API (no answer, or an answer without our
 * correlation ID). It is not an SRS error code; the SRS messages stay for the API's own errors.
 */
export const UNREACHABLE_CODE = 'CLIENT-UNREACHABLE';
export const UNREACHABLE_MESSAGE = 'Venzini could not be reached. Please try again.';
/** No answer in time. A change may have been saved all the same, so the message never says it was not. */
export const TIMEOUT_CODE = 'CLIENT-TIMEOUT';
export const TIMEOUT_READ_MESSAGE = 'Venzini takes too long to answer. Please try again.';
export const TIMEOUT_WRITE_MESSAGE =
  'Venzini took too long to answer, so we cannot tell if this was saved. Reload the page to check before you try again.';
/** The proxy refused a body over its limit; the API never saw it. */
export const TOO_LARGE_CODE = 'CLIENT-TOO-LARGE';
export const TOO_LARGE_MESSAGE =
  'This is too large to send, so nothing was saved. Shorten it and try again.';
/** An answer of the API that this version of the pages cannot read. */
export const UNREADABLE_CODE = 'CLIENT-UNREADABLE';
export const UNREADABLE_MESSAGE =
  'Venzini answered in a way this page does not understand. Reload the page and try again.';

/**
 * How long the browser waits. A read is quick; a plan may wait in the API's queue for about 50 s, and the
 * proxy gives up after 75 s (docs/phase-8-plan.md, 1.4).
 */
const READ_TIMEOUT_MS = 30_000;
const WRITE_TIMEOUT_MS = 80_000;

/** When the API last answered: a request keeps the session alive on the server (NFR-22). */
let lastAnswer = 0;
export const lastAnswerAt = () => lastAnswer;

/**
 * Optional repair step, run once when a request did not reach the API, before a single retry.
 * The demo uses it to reconnect the browser mock API after the browser restarted its worker.
 */
let recovery: (() => Promise<void>) | null = null;
let recovering: Promise<void> | null = null;
export function setApiRecovery(fn: (() => Promise<void>) | null) {
  recovery = fn;
}
async function recover(): Promise<void> {
  if (!recovery) return;
  // Requests failing together share one repair.
  recovering ??= recovery().finally(() => {
    recovering = null;
  });
  await recovering;
}

const clientError = (code: string, message: string, status = 0, correlationId?: string) =>
  new ApiError(status, code, message, undefined, undefined, correlationId);
const tooLate = (method: Method, status?: number) =>
  clientError(
    TIMEOUT_CODE,
    method === 'GET' ? TIMEOUT_READ_MESSAGE : TIMEOUT_WRITE_MESSAGE,
    status,
  );
const unreachable = (status?: number, correlationId?: string) =>
  clientError(UNREACHABLE_CODE, UNREACHABLE_MESSAGE, status, correlationId);

async function send(method: Method, path: string, body: unknown): Promise<Response | null> {
  try {
    return await fetch(`${API_BASE_PATH}${path}`, {
      method,
      credentials: 'same-origin',
      // Business data never goes into the browser's own cache.
      cache: 'no-store',
      signal: AbortSignal.timeout(method === 'GET' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS),
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { [CSRF_HEADER]: CSRF_VALUE } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    if ((e as Partial<Error> | null)?.name === 'TimeoutError') throw tooLate(method);
    return null;
  }
}

/** Every answer of the Venzini API carries a correlation ID (SDD 5.6.1). */
const fromApi = (res: Response | null): boolean => !!res?.headers.get(CORRELATION_HEADER);

/** An answer of the proxy itself (nginx): it waited in vain (504), refused a large body (413), or found no API. */
function proxyFailure(method: Method, status?: number): ApiError {
  if (status === 504) return tooLate(method, status);
  if (status === 413) return clientError(TOO_LARGE_CODE, TOO_LARGE_MESSAGE, status);
  return unreachable(status);
}

/** The API's answer, after one repair when it was not reached (demo only). */
async function answerOf(method: Method, path: string, body: unknown): Promise<Response> {
  let res = await send(method, path, body);
  if (!fromApi(res) && recovery) {
    await recover();
    res = await send(method, path, body);
  }
  if (!res || !fromApi(res)) throw proxyFailure(method, res?.status);
  return res;
}

/** The error of a refused request; an ended session is announced to the page. */
function refusal(res: Response, data: unknown, correlationId: string | undefined): ApiError {
  const parsed = ErrorBody.safeParse(data);
  if (!parsed.success) return unreachable(res.status, correlationId);
  const { code, message, field, details } = parsed.data.error;
  if (code === 'ERR-AUTH-05' && sessionMark() && !announced) {
    announced = true;
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
  }
  return new ApiError(res.status, code, message, field, details, correlationId);
}

interface Options<S extends z.ZodType> {
  body?: unknown;
  schema?: S;
}

async function exchange<S extends z.ZodType>(
  method: Method,
  path: string,
  { body, schema }: Options<S>,
): Promise<z.infer<S>> {
  const res = await answerOf(method, path, body);
  const correlationId = res.headers.get(CORRELATION_HEADER) ?? undefined;
  if (res.status === 204) {
    lastAnswer = Date.now();
    return undefined as z.infer<S>;
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw refusal(res, data, correlationId);
  lastAnswer = Date.now();
  if (!schema) return data as z.infer<S>;
  // Responses are checked against the contract, so a drift shows up at once (SDD 7.1).
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    console.error(`${method} ${path}: unreadable answer`, parsed.error.issues);
    throw clientError(UNREADABLE_CODE, UNREADABLE_MESSAGE, res.status, correlationId);
  }
  return parsed.data;
}

/** The writes on their way: the same one sent again (a double click) shares the first one's answer. */
const underway = new Map<string, Promise<unknown>>();

export function request<S extends z.ZodType>(
  method: Method,
  path: string,
  options: Options<S> = {},
): Promise<z.infer<S>> {
  if (method === 'GET') return exchange(method, path, options);
  const key = `${method} ${path} ${JSON.stringify(options.body)}`;
  const same = underway.get(key);
  if (same) return same as Promise<z.infer<S>>;
  const sent = exchange(method, path, options).finally(() => underway.delete(key));
  underway.set(key, sent);
  return sent;
}

/**
 * Tells the API that the user is still there: called while they work without sending anything (typing,
 * reading), so that the server does not end the session of an active user.
 */
export async function keepSessionAlive(): Promise<void> {
  // A failure needs no message here: an ended session is announced, and any other shows at the next action.
  await exchange('GET', '/me', {}).catch(() => undefined);
}
