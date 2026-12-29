// P8-T1: the check of the answers itself. A table that lets a wrong answer through would prove nothing.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  answerProblems,
  deepStrict,
  outcomeOf,
  PHASE_4_CASES,
  PHASE_6_CASES,
  PHASE_7_CASES,
  PHASE_8_CASES,
  withPassword,
  type ParityCase,
} from './index';
import { rawFixtures } from '../../fixtures';
import { Fixtures } from '../schemas';

const ALL = [...PHASE_4_CASES, ...PHASE_6_CASES, ...PHASE_7_CASES, ...PHASE_8_CASES];
const caseOf = (endpoint: string, method = 'GET'): ParityCase =>
  ALL.find((c) => c.endpoint === endpoint && c.method === method && c.expect.status < 300)!;

describe('answerProblems', () => {
  const { stations } = rawFixtures;
  const station = stations[0]!;

  it('accepts the answers of the contract, by endpoint or by endpoint and method', () => {
    expect(answerProblems(caseOf('API-P4'), 200, { status: 'ok' })).toEqual([]);
    expect(answerProblems(caseOf('API-05', 'POST'), 201, station)).toEqual([]);
    const list = { items: stations, page: 1, page_size: 50, total: 20 };
    expect(answerProblems(caseOf('API-05'), 200, list)).toEqual([]);
    expect(answerProblems(caseOf('API-12'), 200, rawFixtures.optimal.view)).toEqual([]);
  });

  it('finds a missing value, a wrong one, and a key too many at any level', () => {
    const { name: _name, ...noName } = station;
    expect(answerProblems(caseOf('API-05', 'POST'), 201, noName).join()).toContain('name');
    const wrong = { ...station, latitude: 'north' };
    expect(answerProblems(caseOf('API-05', 'POST'), 201, wrong).join()).toContain('latitude');
    const tanks = [{ ...station.tanks[0]!, secret: 1 }];
    expect(answerProblems(caseOf('API-05', 'POST'), 201, { ...station, tanks }).join()).toContain(
      'secret',
    );
  });

  it('reads an error with the error body, whatever the endpoint', () => {
    const error = { code: 'ERR-API-01', message: 'Not here.' };
    expect(answerProblems(caseOf('API-05'), 404, { error })).toEqual([]);
    expect(answerProblems(caseOf('API-05'), 404, { error: { ...error, stack: 'x' } })).not.toEqual(
      [],
    );
  });

  it('wants no body for a logout, and a known endpoint', () => {
    expect(answerProblems(caseOf('API-02', 'POST'), 204, null)).toEqual([]);
    expect(answerProblems(caseOf('API-02', 'POST'), 204, {})).toHaveLength(1);
    const unknown = { ...caseOf('API-05'), method: 'PUT' as const };
    expect(() => answerProblems(unknown, 200, {})).toThrow('No answer schema for API-05 PUT');
  });
});

describe('deepStrict', () => {
  it('refuses unknown keys inside lists, nullable, optional and union values', () => {
    const row = z.object({ id: z.string() });
    const strict = deepStrict(
      z.object({
        list: z.array(row),
        empty: row.nullable(),
        maybe: row.optional(),
        either: z.union([row, z.number()]),
      }),
    );
    const good = { list: [{ id: 'a' }], empty: null, either: 1 };
    const bad = { id: 'a', more: 1 };
    expect(strict.safeParse(good).success).toBe(true);
    for (const change of [{ list: [bad] }, { empty: bad }, { maybe: bad }, { either: bad }])
      expect(strict.safeParse({ ...good, ...change }).success).toBe(false);
  });
});

describe('what the runners fill in', () => {
  it("puts the runner's password in place of the mark, and only there", () => {
    const login = PHASE_8_CASES.find((c) => c.name === 'the manager')!;
    expect(withPassword(login.body, 'own-password')).toEqual({
      login: 'sara.m',
      password: 'own-password',
    });
    expect(withPassword({ password: 'wrong' }, 'own-password')).toEqual({ password: 'wrong' });
    expect(withPassword(undefined, 'own-password')).toBeUndefined();
  });

  it('builds every request about the current plan from a real plan', () => {
    const { view } = Fixtures.parse(rawFixtures).optimal;
    const made = ALL.filter((c) => c.fromPlan).map((c) => c.fromPlan!(view));
    expect(made.length).toBeGreaterThan(50);
    for (const { path } of made) expect(path).toMatch(/^\/(plans|trips)\/[\w-]+/);
  });

  it('compares the message only where the case gives one', () => {
    const body = { error: { code: 'ERR-API-01', message: 'text' } };
    const c = PHASE_8_CASES.find((x) => x.expect.status === 404)!;
    expect(outcomeOf(c, 404, body)).not.toHaveProperty('message');
    expect(outcomeOf({ ...c, expect: { ...c.expect, message: 'text' } }, 404, body)).toMatchObject({
      message: 'text',
    });
  });
});
