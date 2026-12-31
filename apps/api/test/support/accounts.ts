// The seeded accounts of the API tests, and the session cookie of a login.

/** The password of every sample account in the test databases; e2e/real/fixtures.ts types it too. */
export const DEMO_PASSWORD = 'test-demo-password';

export const ACCOUNTS = { manager: 'sara.m', dispatcher: 'karim.b', admin: 'nadia.a' } as const;

/** The session cookie of a login's answer, without its flags. */
export const cookieIn = (login: { headers: Record<string, unknown> }): string =>
  (login.headers['set-cookie'] as string[])[0]!.split(';')[0]!;
