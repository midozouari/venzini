// The first administrator (docs/known-limits.md, P8-T3) on a database without the demo data: the command as a script
// and at the keyboard, its refusals, two at the same moment, then the login and a second user made by the new admin.
// The same way in Docker, from the images: e2e/stack/first-admin.spec.ts.
import { PassThrough } from 'node:stream';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { CSRF_HEADER, CSRF_VALUE } from '@venzini/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFirstAdmin, FirstAdminRefused, reasonOf } from '../../src/admin/first-admin';
import { UserRepository } from '../../src/admin/user.repository';
import { PasswordHasher } from '../../src/auth/password-hasher';
import { ConfigError } from '../../src/core/config/config';
import { PrismaService } from '../../src/core/prisma/prisma.service';
import { createTestApp, TestSchema } from '../support/test-app';

const PASSWORD = 'first-admin-password';
const WHO = ['--name', 'Nour K.', '--login', 'nour.k'];
const schema = new TestSchema();
let app: NestExpressApplication;
let db: Client;
let shown = '';

beforeAll(async () => {
  await schema.create();
  app = await createTestApp({ schema });
  db = new Client({ connectionString: schema.ownerUrl });
  await db.connect();
}, 120_000);

afterAll(async () => {
  await db?.end();
  await app?.close();
  await schema.drop();
});

beforeEach(async () => {
  shown = '';
  await db.query('DELETE FROM session; DELETE FROM login_attempt; DELETE FROM app_user');
});

const users = () => new UserRepository(app.get(PrismaService));
const accounts = async () =>
  (await db.query('SELECT full_name, login, role, status FROM app_user ORDER BY login')).rows;

function terminal(isTTY: boolean) {
  const output = new PassThrough().on('data', (chunk: Buffer) => (shown += chunk.toString()));
  return { input: Object.assign(new PassThrough(), { isTTY }), output };
}

/** The command in a script: the password on the standard input. */
function script(args: string[], input: string): Promise<string> {
  const t = terminal(false);
  t.input.end(input);
  return createFirstAdmin(args, t, users(), new PasswordHasher());
}

/** The command at the keyboard: each answer is typed when its question is shown. */
async function type(args: string[], answers: [question: string, typed: string][]) {
  const t = terminal(true);
  const work = createFirstAdmin(args, t, users(), new PasswordHasher());
  work.catch(() => undefined);
  for (const [question, typed] of answers) {
    await expect.poll(() => shown.split('\n').at(-1)).toContain(question);
    t.input.write(typed);
  }
  return work;
}

const post = (path: string, body: object, cookie = '') =>
  request(app.getHttpServer())
    .post(`/api/v1${path}`)
    .set(CSRF_HEADER, CSRF_VALUE)
    .set('Cookie', cookie)
    .send(body);

describe('on an empty database', () => {
  it('makes an administrator who can log in and add a second user, who can log in too', async () => {
    expect(await script(WHO, `${PASSWORD}\n`)).toBe('nour.k');
    expect(await accounts()).toEqual([
      { full_name: 'Nour K.', login: 'nour.k', role: 'admin', status: 'active' },
    ]);
    const login = await post('/auth/login', { login: 'nour.k', password: PASSWORD });
    expect(login.status).toBe(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    const second = {
      full_name: 'Second User',
      login: 'second.u',
      password: 'second-user-password',
      role: 'manager',
    };
    expect((await post('/users', second, cookie)).status).toBe(201);
    const { login: name, password } = second;
    expect((await post('/auth/login', { login: name, password })).status).toBe(200);
  });

  it('at the keyboard: asks for everything, and never shows the password', async () => {
    const login = await type(
      [],
      [
        ['Full name:', 'Nour K.\r'],
        ['Login:', 'nour.k\r'],
        // A mistake, corrected with the backspace key.
        ['Password', `${PASSWORD}x\u007f\r`],
        ['again', `${PASSWORD}\r`],
      ],
    );
    expect(login).toBe('nour.k');
    expect(shown).toContain('nour.k');
    expect(shown).not.toMatch(/first|admin-|word-|x/i);
    expect((await post('/auth/login', { login, password: PASSWORD })).status).toBe(200);
  });

  it('several lines pasted at once: the password in them is not shown', async () => {
    await expect(
      type(
        [],
        [
          ['Full name:', `Nour K.\rnour.k\r${PASSWORD}\r`],
          ['Login:', '\u0003'],
        ],
      ),
    ).rejects.toThrow('Stopped.');
    expect(shown).not.toContain(PASSWORD);
    expect(await accounts()).toEqual([]);
  });

  it('two different passwords, or Ctrl+C: nothing is made', async () => {
    await expect(
      type(WHO, [
        ['Password', `${PASSWORD}\r`],
        ['again', 'another-password\r'],
      ]),
    ).rejects.toThrow('The two passwords are not the same.');
    shown = '';
    await expect(type(WHO, [['Password', 'half\u0003']])).rejects.toThrow('Stopped.');
    expect(await accounts()).toEqual([]);
  });

  it.each([
    ['a password of 9 characters', WHO, '123456789', 'must be at least 10 characters'],
    ['a password of 201 characters', WHO, 'x'.repeat(201), 'must be at most 200 characters'],
    ['no password', WHO, '', 'must be at least 10 characters'],
    ['two lines', WHO, `${PASSWORD}\nmore`, 'must hold one line'],
    ['a login of 2 characters', ['--name', 'N', '--login', 'ab'], PASSWORD, 'must be 3 to 40'],
    ['an empty name', ['--name', ' ', '--login', 'nour.k'], PASSWORD, 'Full name'],
    ['no login', ['--name', 'Nour K.'], PASSWORD, '--name and --login are needed'],
  ])('%s is refused', async (_name, args, input, message) => {
    const error: unknown = await script(args, input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FirstAdminRefused);
    expect(reasonOf(error)).toContain(message);
    expect(await accounts()).toEqual([]);
  });

  it.each([[['--password', PASSWORD]], [[`--password=${PASSWORD}`]], [[PASSWORD]]])(
    'a password as an argument is refused and not repeated (%#)',
    async (args) => {
      const error: unknown = await script([...WHO, ...args], PASSWORD).catch((e: unknown) => e);
      expect(reasonOf(error)).toMatch(/^Usage: /);
      expect(reasonOf(error)).not.toContain(PASSWORD);
      expect(await accounts()).toEqual([]);
    },
  );

  it('started twice at the same moment: one administrator', async () => {
    const both = await Promise.allSettled([
      script(WHO, PASSWORD),
      script(['--name', 'Other', '--login', 'other.a'], PASSWORD),
    ]);
    expect(both.map((r) => r.status).sort((a, b) => a.localeCompare(b))).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(await accounts()).toHaveLength(1);
  });
});

describe('on a database with accounts', () => {
  const add = (login: string, role: string, status: string) =>
    db.query(
      `INSERT INTO app_user (full_name, login, password_hash, role, status) VALUES ('Some One', $1, 'hash', $2, $3)`,
      [login, role, status],
    );

  it('an active administrator: refused before any question, nothing changed', async () => {
    await add('nadia.a', 'admin', 'active');
    const before = await accounts();
    await expect(type([], [])).rejects.toThrow('already an active administrator');
    expect(shown).toBe('');
    expect(await accounts()).toEqual(before);
  });

  it('only an inactive administrator, or a manager: it works, but not with a login in use', async () => {
    await add('nadia.a', 'admin', 'inactive');
    await add('sara.m', 'manager', 'active');
    await expect(script(['--name', 'N', '--login', 'NADIA.A'], PASSWORD)).rejects.toThrow(
      'This login already exists.',
    );
    expect(await accounts()).toHaveLength(2);
    expect(await script(WHO, PASSWORD)).toBe('nour.k');
  });
});

it('an unexpected error shows its code only', () => {
  expect(reasonOf(Object.assign(new Error(PASSWORD), { code: 'P2039' }))).toBe(
    'Unexpected error (P2039).',
  );
  expect(reasonOf(new Error(PASSWORD))).toBe('Unexpected error (Error).');
  expect(reasonOf(new ConfigError(['JWT_SECRET: is missing']))).toContain('JWT_SECRET');
});
