// P3-T6 API-04 Users through HTTP, the real Nest app and PostgreSQL (SDD 5.6.1, 5.6.3, 6.1.2, 6.3;
// SRS FR-05, 12; TC-FR-05):
// - decision table: each role × each users operation → 200/201, 401 or 403; CSRF header on writes;
// - boundary values: full_name 0/1/80/81, login 2/3/40/41, password 9/10/200/201, page_size 0/1/200/201;
// - equivalence partitioning: duplicate login in another case, unknown role, unknown or malformed ID;
// - state transition (SM-04): active → inactive → active; a session dies right after deactivation, a
//   role change or a password reset; self-deactivation and the last active admin are refused;
// - gray box: OBS-L4 lines carry before/after and never a password or hash; OBS-L3 events; the stored
//   password is Argon2id with its own salt.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { compareText, formatMessage } from '@venzini/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../../prisma/seed-core';
import { UserService } from '../../src/admin/user.service';
import { DEMO_PASSWORD } from '../support/accounts';
import { createTestApp, resetRateLimits, TestSchema } from '../support/test-app';

const NEW_PASSWORD = 'new-account-password';
const USERS = '/api/v1/users';
const ME = '/api/v1/me';
const CSRF = { 'X-Requested-With': 'venzini' };
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

const schema = new TestSchema();
const logLines: string[] = [];
let app: NestExpressApplication;
let db: Client;
let counter = 0;

beforeAll(async () => {
  await schema.create();
  await seed({ connectionString: schema.ownerUrl, demoPassword: DEMO_PASSWORD });
  app = await createTestApp({ schema, logLines });
  db = new Client({ connectionString: schema.ownerUrl });
  await db.connect();
}, 120_000);

afterAll(async () => {
  await db?.end();
  await app?.close();
  await schema.drop();
});

beforeEach(() => resetRateLimits(app));

const http = () => request(app.getHttpServer());

/** Logs in and returns the session cookie. */
async function loginAs(login: string, password = DEMO_PASSWORD): Promise<string> {
  const res = await http().post('/api/v1/auth/login').set(CSRF).send({ login, password });
  expect(res.status, `login ${login}`).toBe(200);
  const setCookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
  return setCookie.split(';')[0]!;
}

const admin = () => loginAs('nadia.a');

/** A unique login for each new account, so tests never collide. */
const uniqueLogin = (prefix = 'user') => `${prefix}.${++counter}`;

function createUser(cookie: string, body: Record<string, unknown>) {
  return http().post(USERS).set(CSRF).set('Cookie', cookie).send(body);
}

function patchUser(cookie: string, id: string, body: Record<string, unknown>) {
  return http().patch(`${USERS}/${id}`).set(CSRF).set('Cookie', cookie).send(body);
}

/** A new account made by the admin; returns its ID and login. */
async function newUser(
  role: 'manager' | 'dispatcher' | 'admin' = 'manager',
): Promise<{ id: string; login: string }> {
  const login = uniqueLogin(role);
  const res = await createUser(await admin(), {
    full_name: 'Test Person',
    login,
    password: NEW_PASSWORD,
    role,
  });
  expect(res.status).toBe(201);
  return { id: res.body.id as string, login };
}

async function idOf(login: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>('SELECT id FROM app_user WHERE login = $1', [
    login,
  ]);
  return rows[0]!.id;
}

const error = (code: Parameters<typeof formatMessage>[0], params = {}, field?: string) => ({
  error: { code, message: formatMessage(code, params), ...(field ? { field } : {}) },
});

/** The JSON log lines written since `from`, of one log (OBS-L3 or OBS-L4). */
function linesOf(log: 'OBS-L3' | 'OBS-L4', from = 0): Record<string, unknown>[] {
  return logLines
    .slice(from)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.log === log);
}

describe('Decision table: role × users operation', () => {
  const cases = [
    { who: 'no session', login: null, list: 401, create: 401, patch: 401 },
    { who: 'manager', login: 'sara.m', list: 403, create: 403, patch: 403 },
    { who: 'dispatcher', login: 'karim.b', list: 403, create: 403, patch: 403 },
    { who: 'admin', login: 'nadia.a', list: 200, create: 201, patch: 200 },
  ] as const;

  it.each(cases)('$who: list $list, create $create, edit $patch', async (c) => {
    const cookie = c.login ? await loginAs(c.login) : '';
    const target = await idOf('youssef.t');
    const list = http().get(USERS);
    const res = {
      list: (await (cookie ? list.set('Cookie', cookie) : list)).status,
      create: (
        await createUser(cookie, {
          full_name: 'Decision Table',
          login: uniqueLogin('dt'),
          password: NEW_PASSWORD,
          role: 'dispatcher',
        })
      ).status,
      patch: (await patchUser(cookie, target, { full_name: 'Youssef T.' })).status,
    };
    expect(res).toEqual({ list: c.list, create: c.create, patch: c.patch });
  });

  it('a forbidden call answers 403 ERR-AUTH-04 and changes nothing', async () => {
    const before = await db.query('SELECT count(*) FROM app_user');
    const res = await createUser(await loginAs('sara.m'), {
      full_name: 'Not Allowed',
      login: uniqueLogin('no'),
      password: NEW_PASSWORD,
      role: 'admin',
    });
    expect(res.body).toEqual(error('ERR-AUTH-04'));
    expect((await db.query('SELECT count(*) FROM app_user')).rows).toEqual(before.rows);
  });

  it.each(['post', 'patch'] as const)(
    '%s without X-Requested-With → 403 ERR-AUTH-06',
    async (m) => {
      const cookie = await admin();
      const req =
        m === 'post' ? http().post(USERS) : http().patch(`${USERS}/${await idOf('youssef.t')}`);
      const res = await req.set('Cookie', cookie).send({ full_name: 'No Csrf' });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ERR-AUTH-06');
    },
  );

  it('there is no delete: DELETE /users/{id} is not a route (404)', async () => {
    const res = await http()
      .delete(`${USERS}/${await idOf('youssef.t')}`)
      .set(CSRF)
      .set('Cookie', await admin());
    expect(res.status).toBe(404);
  });
});

describe('Boundary values: field lengths and paging', () => {
  const create = (overrides: Record<string, unknown>) =>
    admin().then((cookie) =>
      createUser(cookie, {
        full_name: 'Boundary Person',
        login: uniqueLogin('bva'),
        password: NEW_PASSWORD,
        role: 'manager',
        ...overrides,
      }),
    );

  it.each([
    { len: 0, status: 400, code: 'ERR-VAL-01' },
    { len: 1, status: 201 },
    { len: 80, status: 201 },
    { len: 81, status: 400, code: 'ERR-VAL-02' },
  ])('full_name of $len characters → $status', async ({ len, status, code }) => {
    const res = await create({ full_name: 'F'.repeat(len) });
    expect(res.status).toBe(status);
    if (code) expect(res.body.error).toMatchObject({ code, field: 'full_name' });
  });

  it.each([
    { len: 2, status: 400 },
    { len: 3, status: 201 },
    { len: 40, status: 201 },
    { len: 41, status: 400 },
  ])('login of $len characters → $status', async ({ len, status }) => {
    const base = `l${++counter}x`;
    const login = base.padEnd(len, 'z').slice(0, len);
    const res = await create({ login });
    expect(res.status).toBe(status);
    if (status === 400) {
      expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'login' });
    }
  });

  it.each([
    { len: 9, status: 400 },
    { len: 10, status: 201 },
    { len: 200, status: 201 },
    { len: 201, status: 400 },
  ])('password of $len characters on create → $status', async ({ len, status }) => {
    const res = await create({ password: 'p'.repeat(len) });
    expect(res.status).toBe(status);
    if (status === 400) {
      expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'password' });
    }
  });

  it.each([
    { len: 9, status: 400 },
    { len: 10, status: 200 },
    { len: 200, status: 200 },
    { len: 201, status: 400 },
  ])('password of $len characters on reset → $status', async ({ len, status }) => {
    const { id } = await newUser();
    const res = await patchUser(await admin(), id, { password: 'q'.repeat(len) });
    expect(res.status).toBe(status);
  });

  it.each([
    { size: 0, status: 400 },
    { size: 1, status: 200 },
    { size: 200, status: 200 },
    { size: 201, status: 400 },
  ])('page_size $size → $status', async ({ size, status }) => {
    const res = await http()
      .get(`${USERS}?page_size=${size}`)
      .set('Cookie', await admin());
    expect(res.status).toBe(status);
    if (status === 200) expect(res.body.items.length).toBeLessThanOrEqual(size);
    else expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'page_size' });
  });
});

describe('Equivalence partitioning: lists, duplicates, roles and IDs', () => {
  it('lists with the SDD paging defaults, by full name, never a password or hash', async () => {
    const res = await http()
      .get(USERS)
      .set('Cookie', await admin());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, page_size: 50 });
    const { rows } = await db.query<{ n: string }>('SELECT count(*) AS n FROM app_user');
    expect(res.body.total).toBe(Number(rows[0]!.n));
    const names = (res.body.items as { full_name: string }[]).map((u) => u.full_name);
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(Object.keys(res.body.items[0]).sort(compareText)).toEqual(
      ['created_at', 'full_name', 'id', 'login', 'role', 'status'].sort(compareText),
    );
    expect(JSON.stringify(res.body)).not.toContain('argon2');
  });

  it('pages do not overlap and together cover every account', async () => {
    const cookie = await admin();
    const first = await http().get(`${USERS}?page=1&page_size=3`).set('Cookie', cookie);
    const second = await http().get(`${USERS}?page=2&page_size=3`).set('Cookie', cookie);
    const ids = [...first.body.items, ...second.body.items].map((u: { id: string }) => u.id);
    expect(new Set(ids).size).toBe(6);
    expect(first.body.total).toBe(second.body.total);
  });

  it('a login that exists in another case → 400 ERR-VAL-03 on login', async () => {
    const cookie = await admin();
    const login = uniqueLogin('Case.Login');
    const body = { full_name: 'Case One', login, password: NEW_PASSWORD, role: 'manager' };
    expect((await createUser(cookie, body)).status).toBe(201);
    const res = await createUser(cookie, { ...body, login: login.toUpperCase() });
    expect(res.status).toBe(400);
    expect(res.body).toEqual(error('ERR-VAL-03', { item: 'login' }, 'login'));
  });

  it.each(['driver', 'Admin', ''])('role "%s" → 400 ERR-VAL-02 on role', async (role) => {
    const res = await createUser(await admin(), {
      full_name: 'Role Check',
      login: uniqueLogin('role'),
      password: NEW_PASSWORD,
      role,
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'role' });
  });

  it('an unknown field (for example password_hash) → 400 ERR-VAL-02', async () => {
    const res = await patchUser(await admin(), await idOf('youssef.t'), { password_hash: 'x' });
    expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'password_hash' });
  });

  it('a login cannot be changed by PATCH', async () => {
    const res = await patchUser(await admin(), await idOf('youssef.t'), { login: 'new.login' });
    expect(res.body.error).toMatchObject({ code: 'ERR-VAL-02', field: 'login' });
  });

  it('an empty PATCH → 400', async () => {
    const res = await patchUser(await admin(), await idOf('youssef.t'), {});
    expect(res.status).toBe(400);
  });

  it.each([UNKNOWN_ID, 'not-a-uuid', '1'])('user ID "%s" → 404 ERR-API-01', async (id) => {
    const res = await patchUser(await admin(), id, { full_name: 'Nobody' });
    expect(res.status).toBe(404);
    expect(res.body).toEqual(error('ERR-API-01'));
  });
});

describe('State transition: the account (SM-04) and its sessions', () => {
  it('active → inactive → active: login refused while inactive, allowed again after', async () => {
    const { id, login } = await newUser('dispatcher');
    const cookie = await admin();
    expect((await patchUser(cookie, id, { status: 'inactive' })).body.status).toBe('inactive');
    const refused = await http()
      .post('/api/v1/auth/login')
      .set(CSRF)
      .send({ login, password: NEW_PASSWORD });
    expect(refused.body.error.code).toBe('ERR-AUTH-02');
    expect((await patchUser(cookie, id, { status: 'active' })).body.status).toBe('active');
    await loginAs(login, NEW_PASSWORD);
  });

  it('deactivation ends every session of the user at once', async () => {
    const { id, login } = await newUser();
    const first = await loginAs(login, NEW_PASSWORD);
    const second = await loginAs(login, NEW_PASSWORD);
    expect((await http().get(ME).set('Cookie', first)).status).toBe(200);
    await patchUser(await admin(), id, { status: 'inactive' });
    for (const s of [first, second]) {
      expect((await http().get(ME).set('Cookie', s)).body.error.code).toBe('ERR-AUTH-05');
    }
    const { rows } = await db.query(
      'SELECT count(*)::int AS n FROM session WHERE user_id = $1 AND revoked_at IS NULL',
      [id],
    );
    expect(rows[0].n).toBe(0);
  });

  it('a role change ends the session; the new role applies at the next login', async () => {
    const { id, login } = await newUser('manager');
    const old = await loginAs(login, NEW_PASSWORD);
    await patchUser(await admin(), id, { role: 'dispatcher' });
    expect((await http().get(ME).set('Cookie', old)).status).toBe(401);
    const fresh = await loginAs(login, NEW_PASSWORD);
    expect((await http().get(ME).set('Cookie', fresh)).body.user.role).toBe('dispatcher');
  });

  it('a password reset ends the session (security addition); only the new password works', async () => {
    const { id, login } = await newUser();
    const old = await loginAs(login, NEW_PASSWORD);
    await patchUser(await admin(), id, { password: 'another-account-password' });
    expect((await http().get(ME).set('Cookie', old)).status).toBe(401);
    const wrong = await http()
      .post('/api/v1/auth/login')
      .set(CSRF)
      .send({ login, password: NEW_PASSWORD });
    expect(wrong.status).toBe(401);
    await loginAs(login, 'another-account-password');
  });

  it('a name change keeps the session', async () => {
    const { id, login } = await newUser();
    const s = await loginAs(login, NEW_PASSWORD);
    await patchUser(await admin(), id, { full_name: 'Renamed Person' });
    expect((await http().get(ME).set('Cookie', s)).body.user.full_name).toBe('Renamed Person');
  });

  it('an admin deactivating their own account → 400 ERR-VAL-07, nothing changes', async () => {
    const cookie = await admin();
    const res = await patchUser(cookie, await idOf('nadia.a'), { status: 'inactive' });
    expect(res.body).toEqual(error('ERR-VAL-07', {}, 'status'));
    expect((await http().get(ME).set('Cookie', cookie)).status).toBe(200);
  });

  it('the last active admin cannot give up the admin role → 400 ERR-VAL-07', async () => {
    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM app_user WHERE role = 'admin' AND status = 'active'",
    );
    expect(rows[0].n).toBe(1);
    const res = await patchUser(await admin(), await idOf('nadia.a'), { role: 'manager' });
    expect(res.body).toEqual(error('ERR-VAL-07', {}, 'role'));
  });

  it('with a second admin, either may be demoted or deactivated by the other', async () => {
    const other = await newUser('admin');
    const otherCookie = await loginAs(other.login, NEW_PASSWORD);
    // The second admin demotes themselves: another active admin remains.
    expect((await patchUser(otherCookie, other.id, { role: 'manager' })).status).toBe(200);
    expect((await http().get(ME).set('Cookie', otherCookie)).status).toBe(401);
    await patchUser(await admin(), other.id, { status: 'inactive' });
  });

  it('two admins deactivating each other at the same moment: one active admin always remains', async () => {
    // Called on the service directly, so both transactions really overlap (over HTTP the guards and
    // hashing spread the two requests apart). Repeated, because a race shows only some of the time.
    const service = app.get(UserService);
    const nadia = { id: await idOf('nadia.a'), fullName: 'Nadia A.', role: 'admin' as const };
    for (let round = 0; round < 5; round++) {
      const other = await newUser('admin');
      const otherActor = { id: other.id, fullName: 'Test Person', role: 'admin' as const };
      const results = await Promise.allSettled([
        service.update({ ...nadia, sessionId: 'n/a' }, other.id, { status: 'inactive' }),
        service.update({ ...otherActor, sessionId: 'n/a' }, nadia.id, { status: 'inactive' }),
      ]);
      expect(results.map((r) => r.status).sort(compareText)).toEqual(['fulfilled', 'rejected']);
      const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(refused.reason).toMatchObject({ code: 'ERR-VAL-07', field: 'status' });
      const { rows } = await db.query(
        "SELECT count(*)::int AS n FROM app_user WHERE role = 'admin' AND status = 'active'",
      );
      expect(rows[0].n).toBe(1);
      // Back to nadia.a as the only active admin.
      await db.query(
        "UPDATE app_user SET status = 'inactive' WHERE role = 'admin' AND login <> 'nadia.a'",
      );
      await db.query("UPDATE app_user SET status = 'active' WHERE login = 'nadia.a'");
    }
  });

  it('a PATCH with the current values changes nothing and writes no log line', async () => {
    const { id } = await newUser();
    const from = logLines.length;
    const res = await patchUser(await admin(), id, { full_name: 'Test Person', role: 'manager' });
    expect(res.status).toBe(200);
    expect(linesOf('OBS-L4', from)).toEqual([]);
  });
});

describe('Gray box: logs and the stored password', () => {
  it('OBS-L4 user.created: after values, no before, never the password', async () => {
    const from = logLines.length;
    const { id, login } = await newUser('dispatcher');
    const lines = linesOf('OBS-L4', from);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      event: 'user.created',
      actor_id: await idOf('nadia.a'),
      actor_role: 'admin',
      user_id: id,
      before: null,
      after: { full_name: 'Test Person', login, role: 'dispatcher', status: 'active' },
    });
  });

  it('OBS-L4 user.updated: only what changed, before and after; OBS-L3 role and status events', async () => {
    const { id, login } = await newUser('manager');
    await loginAs(login, NEW_PASSWORD);
    const from = logLines.length;
    await patchUser(await admin(), id, {
      full_name: 'Changed Name',
      role: 'dispatcher',
      status: 'inactive',
      password: 'changed-account-password',
    });
    const [change] = linesOf('OBS-L4', from);
    expect(change).toMatchObject({
      event: 'user.updated',
      user_id: id,
      before: { full_name: 'Test Person', role: 'manager', status: 'active' },
      after: {
        full_name: 'Changed Name',
        role: 'dispatcher',
        status: 'inactive',
        password_changed: true,
      },
    });
    expect(Object.keys(change!.before as object)).not.toContain('password_changed');
    const security = linesOf('OBS-L3', from).filter((l) => String(l.event).startsWith('user.'));
    expect(security.map((l) => l.event)).toEqual([
      'user.role_changed',
      'user.deactivated',
      'user.password_reset',
    ]);
    for (const line of security) {
      expect(line).toMatchObject({
        user_id: await idOf('nadia.a'),
        role: 'admin',
        target_user_id: id,
        revoked_sessions: 1,
      });
    }
    expect(security[0]).toMatchObject({ from_role: 'manager', to_role: 'dispatcher' });
  });

  it('OBS-L3 user.reactivated with no sessions revoked', async () => {
    const { id } = await newUser();
    const cookie = await admin();
    await patchUser(cookie, id, { status: 'inactive' });
    const from = logLines.length;
    await patchUser(cookie, id, { status: 'active' });
    expect(linesOf('OBS-L3', from).find((l) => l.event === 'user.reactivated')).toMatchObject({
      target_user_id: id,
      revoked_sessions: 0,
    });
  });

  it('no log line ever holds a password or a hash', async () => {
    const { rows } = await db.query<{ password_hash: string }>(
      "SELECT password_hash FROM app_user WHERE login LIKE '%.%'",
    );
    const all = logLines.join('\n');
    for (const secret of [
      NEW_PASSWORD,
      'changed-account-password',
      'another-account-password',
      DEMO_PASSWORD,
    ]) {
      expect(all).not.toContain(secret);
    }
    expect(all).not.toContain('$argon2');
    for (const { password_hash } of rows) expect(all).not.toContain(password_hash);
  });

  it('the stored password is Argon2id with its own salt (same password, different salts)', async () => {
    const a = await newUser();
    const b = await newUser();
    const { rows } = await db.query<{ password_hash: string }>(
      'SELECT password_hash FROM app_user WHERE id = ANY($1::uuid[]) ORDER BY login',
      [[a.id, b.id]],
    );
    const salts = rows.map(({ password_hash }) => {
      expect(password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[^$]+\$[^$]+$/);
      return password_hash.split('$')[4];
    });
    expect(salts[0]).not.toBe(salts[1]);
    expect(rows[0]!.password_hash).not.toBe(rows[1]!.password_hash);
  });
});
