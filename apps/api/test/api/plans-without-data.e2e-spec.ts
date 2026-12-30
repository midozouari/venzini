// "Generate plan" on a database that was never filled (docs/known-limits.md): the manager reads that data is
// missing (ERR-PLAN-01, FR-39), whatever the day, and nothing is stored. Its own database schema, removed at the end.
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CSRF_HEADER, CSRF_VALUE } from '@venzini/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PasswordHasher } from '../../src/auth/password-hasher';
import { FixedClock } from '../../src/testing/fixed-clock';
import { createTestApp, TestSchema } from '../support/test-app';

const PASSWORD = 'manager-account-password';
const schema = new TestSchema();
let app: NestExpressApplication;
let db: Client;

beforeAll(async () => {
  await schema.create();
  app = await createTestApp({ schema, clock: new FixedClock('2026-12-30T09:00:00.000Z') });
  db = new Client({ connectionString: schema.ownerUrl });
  await db.connect();
  await db.query(
    `INSERT INTO app_user (full_name, login, password_hash, role) VALUES ('Nour K.', 'nour.k', $1, 'manager')`,
    [await new PasswordHasher().hash(PASSWORD)],
  );
}, 120_000);

afterAll(async () => {
  await db?.end();
  await app?.close();
  await schema.drop();
});

/** The number of rows of every table a plan or its forecasts could be written to. */
async function stored() {
  const { rows } = await db.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
       AND table_name NOT IN ('app_user', 'session', 'login_attempt', '_prisma_migrations') ORDER BY 1`,
  );
  const counts: Record<string, number> = {};
  for (const { table_name: name } of rows)
    counts[name] = (await db.query(`SELECT 1 FROM "${name}"`)).rowCount!;
  return counts;
}

it('says which data is missing, for the first day of the page and for tomorrow, and stores nothing', async () => {
  const post = (path: string, body: object, cookie = '') =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set(CSRF_HEADER, CSRF_VALUE)
      .set('Cookie', cookie)
      .send(body);
  const login = await post('/auth/login', { login: 'nour.k', password: PASSWORD });
  expect(login.status).toBe(200);
  const cookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
  const before = await stored();
  expect(Object.keys(before)).toEqual(
    expect.arrayContaining(['plan', 'route', 'stop', 'forecast']),
  );

  for (const [day, words] of [
    ['2026-11-03', '03 Nov 2026'],
    ['2026-12-31', '31 Dec 2026'],
  ] as const) {
    const res = await post('/plans', { delivery_day: day }, cookie);
    expect([res.status, res.body.error.code]).toEqual([422, 'ERR-PLAN-01']);
    expect(res.body.error.message).toBe(
      `No plan can be made: no stations, warehouses, tankers, drivers, sales history or unloading times for ${words}.`,
    );
  }
  expect(await stored()).toEqual(before);
});
