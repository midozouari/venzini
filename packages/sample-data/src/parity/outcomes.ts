// The expected outcomes the parity tables share (phase-4.ts, phase-6.ts, phase-7.ts, phase-8.ts).

/** `message` only where the reason matters (the same code and field can come from another rule). */
export interface Outcome {
  status: number;
  code?: string;
  field?: string;
  message?: string;
}

export const ok = { status: 200 };
export const unauthenticated = { status: 401, code: 'ERR-AUTH-05' };
export const forbidden = { status: 403, code: 'ERR-AUTH-04' };
export const noCsrf = { status: 403, code: 'ERR-AUTH-06' };
export const notFound = { status: 404, code: 'ERR-API-01' };
export const decided = { status: 409, code: 'ERR-VAL-04' };
export const missing = (field: string) => ({ status: 400, code: 'ERR-VAL-01', field });
export const invalid = (field?: string, message?: string): Outcome => ({
  status: 400,
  code: 'ERR-VAL-02',
  ...(field ? { field } : {}),
  ...(message ? { message } : {}),
});
