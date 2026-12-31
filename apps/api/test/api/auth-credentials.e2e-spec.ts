// P3-T2 passwords and lockout against a seeded test schema (gray box, SDD 8.2): no plain-text password
// anywhere in the database after the seed (TC-SEC-02, NFR-06), and AuthService.verifyCredentials through
// the real Nest module and PostgreSQL: recorded attempts, the lock stored on the account (NFR-21), the
// seeded lock of rania.m, the inactive omar.b, and logins matched ignoring case but never as a pattern.
import { compareText } from '@venzini/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { AuthService } from '../../src/auth/auth.service';
import { PasswordHasher } from '../../src/auth/password-hasher';
import { VenziniError } from '../../src/core/errors/venzini-error';
import { FixedClock } from '../../src/testing/fixed-clock';
import { DEMO_PASSWORD } from '../support/accounts';
import { createTestApp, TestSchema } from '../support/test-app';

/** The sample data's demo clock (DEMO_NOW): 02 Nov 2026 08:00 Tunis time. */
const DEMO_NOW = '2026-11-02T07:00:00Z';

const schema = new TestSchema();
const clock = new FixedClock(DEMO_NOW);
let app: NestExpressApplication;
let db: Client;
let auth: AuthService;

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, clock });
  await app.init();
  auth = app.get(AuthService);
  db = new Client({ connectionString: schema.ownerUrl });
  await db.connect();
}, 120_000);

afterAll(async () => {
  await db?.end();
  await app?.close();
  await schema.drop();
});

async function codeOf(login: string, password: string): Promise<string> {
  try {
    await auth.verifyCredentials(login, password, '192.0.2.99');
    return 'ok';
  } catch (error) {
    if (error instanceof VenziniError) return error.code;
    throw error;
  }
}

async function attemptsOf(login: string): Promise<{ user_id: string | null; success: boolean }[]> {
  const { rows } = await db.query<{ user_id: string | null; success: boolean }>(
    'SELECT user_id, success FROM login_attempt WHERE login = $1 ORDER BY id',
    [login],
  );
  return rows;
}

describe('TC-SEC-02 (gray box): no plain-text password in the database after the seed', () => {
  it('no text, varchar or JSON column of any table contains the demo password', async () => {
    const { rows: columns } = await db.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = $1 AND data_type IN ('text', 'character varying', 'json', 'jsonb')
        ORDER BY table_name, column_name`,
      [schema.name],
    );
    expect(columns.length).toBeGreaterThan(20);
    const found: string[] = [];
    for (const { table_name, column_name } of columns) {
      const { rows } = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM "${table_name}" WHERE "${column_name}"::text ILIKE '%' || $1 || '%'`,
        [DEMO_PASSWORD],
      );
      if ((rows[0]?.n ?? 0) > 0) found.push(`${table_name}.${column_name}`);
    }
    expect(found).toEqual([]);
  });

  it('every password_hash is an Argon2id PHC string with the SDD parameters and its own salt', async () => {
    const { rows } = await db.query<{ password_hash: string }>(
      'SELECT password_hash FROM app_user',
    );
    expect(rows).toHaveLength(7);
    for (const { password_hash } of rows) {
      expect(password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$/);
    }
    expect(new Set(rows.map((r) => r.password_hash.split('$')[4])).size).toBe(7);
  });

  it('a hash made by the PasswordHasher verifies against the seeded one (same parameters)', async () => {
    const { rows } = await db.query<{ password_hash: string }>(
      "SELECT password_hash FROM app_user WHERE login = 'sara.m'",
    );
    const hasher = app.get(PasswordHasher);
    expect(await hasher.verify(rows[0]!.password_hash, DEMO_PASSWORD)).toBe(true);
    expect((await hasher.hash(DEMO_PASSWORD)).split('$').slice(0, 4)).toEqual(
      rows[0]!.password_hash.split('$').slice(0, 4),
    );
  });
});

describe('TC-SEC-03 verifyCredentials and the lockout on PostgreSQL', () => {
  it('a valid login returns the ID, name and role (never the hash) and records a success', async () => {
    const before = (await attemptsOf('sara.m')).length;
    const user = await auth.verifyCredentials('sara.m', DEMO_PASSWORD, '192.0.2.99');
    expect(user.role).toBe('manager');
    expect(Object.keys(user).sort(compareText)).toEqual(['fullName', 'id', 'role']);
    const rows = await attemptsOf('sara.m');
    expect(rows).toHaveLength(before + 1);
    expect(rows.at(-1)).toEqual({ user_id: user.id, success: true });
  });

  it('a login in another case finds the account; a pattern character never matches', async () => {
    expect(await codeOf('KARIM.B', DEMO_PASSWORD)).toBe('ok');
    // In SQL LIKE, "_" matches any one character, so "karim_b" would match "karim.b".
    expect(await codeOf('karim_b', DEMO_PASSWORD)).toBe('ERR-AUTH-01');
    expect(await attemptsOf('karim_b')).toEqual([{ user_id: null, success: false }]);
  });

  it('the inactive omar.b gives ERR-AUTH-02 with the right password, ERR-AUTH-01 with a wrong one', async () => {
    expect(await codeOf('omar.b', DEMO_PASSWORD)).toBe('ERR-AUTH-02');
    expect(await codeOf('omar.b', 'wrong password')).toBe('ERR-AUTH-01');
  });

  it("rania.m's seeded lock gives ERR-AUTH-03 with 12 minutes left, and is not recorded", async () => {
    const before = (await attemptsOf('rania.m')).length;
    const error = await auth.verifyCredentials('rania.m', DEMO_PASSWORD).catch((e: unknown) => e);
    expect(error).toMatchObject({
      code: 'ERR-AUTH-03',
      params: { n: 12 },
      details: { retry_after_min: 12 },
    });
    expect(await attemptsOf('rania.m')).toHaveLength(before);
  });

  it('the 5th failure stores locked_until on the account; the 6th attempt is refused', async () => {
    const codes: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      codes.push(await codeOf('leila.k', 'wrong password'));
      clock.advance(0, 30);
    }
    expect(codes).toEqual(Array(5).fill('ERR-AUTH-01'));
    const { rows } = await db.query<{ locked_until: Date }>(
      "SELECT locked_until FROM app_user WHERE login = 'leila.k'",
    );
    // 5th failure at DEMO_NOW + 2:00, locked for 15 minutes.
    expect(rows[0]!.locked_until.toISOString()).toBe('2026-11-02T07:17:00.000Z');
    expect(await codeOf('leila.k', DEMO_PASSWORD)).toBe('ERR-AUTH-03');
    clock.set('2026-11-02T07:17:00Z');
    expect(await codeOf('leila.k', DEMO_PASSWORD)).toBe('ok');
  });
});
