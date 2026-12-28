// P7 Build 4b: API-17 and API-18 on the sample history and on entries added in SQL (SDD 5.6.5, FR-73, NFR-14, BR-13), through
// HTTP and PostgreSQL. The labels and names of entries the API writes are in history-entries.e2e-spec.ts.
import {
  type DecisionListItem,
  CSRF_HEADER,
  CSRF_VALUE,
  DecisionEntry,
  formatMessage,
} from '@venzini/contracts';
import { rawFixtures } from '@venzini/sample-data/fixtures';
import { describe, expect, it } from 'vitest';
import { useApiSuite } from '../support/api-suite';
import { addEntries, type Filters, historyCalls } from '../support/history-calls';
import { SAMPLE_ENTRY } from '../support/route-cases';

const suite = useApiSuite();
const { get, list, entry } = historyCalls(suite);

const NOT_FOUND = { error: { code: 'ERR-API-01', message: formatMessage('ERR-API-01') } };
/** The sample entries as the mock shows them, with the milliseconds PostgreSQL gives back. */
const SAMPLE = rawFixtures.decisions.map((e) =>
  DecisionEntry.parse({
    ...e,
    decided_at: new Date(e.decided_at).toISOString(),
  }),
);
const YOUSSEF = SAMPLE.find((e) => e.manager.full_name === 'Youssef T.')!.manager.id;
const ids = (items: readonly { entry_id: string }[]) => items.map((i) => i.entry_id);
const tunisDay = (iso: string) => new Date(Date.parse(iso) + 3_600_000).toISOString().slice(0, 10);

describe('the sample history (before any entry is added)', () => {
  it('lists the 30 entries newest first, the same as the mock, for the three roles', async () => {
    for (const role of ['manager', 'dispatcher', 'admin'] as const) {
      const { items, ...page } = await list({}, role);
      expect(page).toEqual({ page: 1, page_size: 50, total: 30 });
      expect(ids(items)).toEqual(ids(SAMPLE));
      items.forEach((item, i) => expect(SAMPLE[i]).toMatchObject(item));
    }
  });

  it('reads each of the 30 in full with the strict schemas, the same as the mock', async () => {
    for (const e of SAMPLE) expect(await entry(e.entry_id)).toEqual(e);
    for (const role of ['dispatcher', 'admin'] as const)
      expect(await entry(SAMPLE_ENTRY, role)).toEqual(SAMPLE[0]);
  });

  type Rule = (e: DecisionEntry) => boolean;
  const TYPES: Record<string, Rule> = {
    approved: (e) => e.plan_label !== 'not dispatched',
    rejected: (e) => e.plan_label === 'not dispatched',
    modified: (e) => e.plan_label === 'modified',
    not_dispatched: (e) => e.plan_label === 'not dispatched',
  };
  const FILTERS: [Filters, Rule][] = [
    ...Object.entries(TYPES).map(([type, rule]): [Filters, Rule] => [{ type }, rule]),
    [{ from: '2026-10-24' }, (e) => tunisDay(e.decided_at) >= '2026-10-24'],
    [{ to: '2026-10-24' }, (e) => tunisDay(e.decided_at) <= '2026-10-24'],
    [{ station: 'ST013' }, (e) => e.station_id === 'ST013'],
    [{ user: YOUSSEF }, (e) => e.manager.id === YOUSSEF],
    [{ user: YOUSSEF.toUpperCase() }, (e) => e.manager.id === YOUSSEF],
    [{ q: 'st01' }, (e) => e.station_id?.startsWith('ST01') ?? false],
    [{ q: '  YOUSSEF ' }, (e) => e.manager.id === YOUSSEF],
  ];

  it.each(FILTERS)('the filter %j alone', async (query, rule) => {
    const expected = SAMPLE.filter(rule);
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(30);
    const { items, total } = await list(query);
    expect([ids(items), total]).toEqual([ids(expected), expected.length]);
  });

  it('finds a station by a part of its name, in any case', async () => {
    const named = SAMPLE.find((e) => 'station_name' in e.original_recommendation)!;
    const { station_name } = named.original_recommendation as { station_name: string };
    const { items } = await list({ q: station_name.slice(1).toUpperCase() });
    expect(ids(items)).toContain(named.entry_id);
    expect(new Set(items.map((i) => i.station_id))).toEqual(new Set([named.station_id]));
  });

  it('each pair of filters, then all together: what both let through', async () => {
    let checked = 0;
    for (const [a, ruleA] of FILTERS)
      for (const [b, ruleB] of FILTERS) {
        if (Object.keys(a)[0]! in b) continue;
        const { items } = await list({ ...a, ...b });
        const expected = SAMPLE.filter((e) => ruleA(e) && ruleB(e));
        expect(ids(items), JSON.stringify([a, b])).toEqual(ids(expected));
        checked++;
      }
    expect(checked).toBeGreaterThan(80);
    const all = { from: '2026-10-20', to: '2026-10-25', type: 'not_dispatched', q: 'sara' };
    const [hit] = SAMPLE.filter((e) => e.station_id === 'ST013' && e.decision === 'rejected').slice(
      -1,
    );
    const found = await list({ ...all, station: 'ST013', user: hit!.manager.id });
    expect(ids(found.items)).toEqual([hit!.entry_id]);
    expect((await list({ ...all, station: 'ST013', user: YOUSSEF })).total).toBe(0);
  });

  it('empty filters filter nothing', async () => {
    expect((await list({ station: '', user: '', q: '   ' })).total).toBe(30);
  });
});

describe('what the query refuses or does not find', () => {
  it.each([
    [{ from: '2026-10-31', to: '2026-10-30' }, 'to', 'To: must be on or after the start date'],
    [{ from: '2026-11-31' }, 'from', undefined],
    [{ to: '0000-01-01' }, 'to', undefined],
    [{ type: 'draft' }, 'type', undefined],
    [{ page: 0 }, 'page', undefined],
    [{ page: 1.5 }, 'page', undefined],
    [{ page_size: 201 }, 'page_size', undefined],
    [{ q: 'x'.repeat(81) }, 'q', undefined],
    [{ q: 'a\0b' }, 'q', 'Q: contains a character that is not allowed'],
    [{ user: '\0' }, 'user', 'User: contains a character that is not allowed'],
    [{ station: 'ST001\0' }, 'station', 'Station: contains a character that is not allowed'],
  ])('%j → 400 ERR-VAL-02', async (query, field, message) => {
    const res = await get('', query as unknown as Filters);
    expect([res.status, res.body.error]).toMatchObject([
      400,
      { code: 'ERR-VAL-02', field, ...(message ? { message } : {}) },
    ]);
  });

  it('a parameter sent twice → 400, never a guess', async () => {
    expect((await get('?q=a&q=b')).status).toBe(400);
  });

  it.each([
    ['q', '%'],
    ['q', '_'],
    ['q', 'ST01_'],
    ['q', 'S%4'],
    ['q', '\\'],
    ['q', "' OR '1'='1"],
    ['q', "%' OR 1=1 --"],
    ['q', "x') OR true --"],
    ['station', "ST004' OR '1'='1"],
    ['station', 'ST0%'],
    ['station', 'ST999'],
    ['user', "x' OR '1'='1"],
    ['user', 'sara.m'],
    ['user', '00000000-0000-4000-8000-000000000000'],
  ])('%s=%j finds nothing, and is no error', async (name, value) => {
    expect(await list({ [name]: value })).toEqual({ items: [], page: 1, page_size: 50, total: 0 });
  });

  it.each([
    '00000000-0000-4000-8000-000000000000',
    'LOG-1',
    '1',
    `${SAMPLE_ENTRY}0`,
    `${SAMPLE_ENTRY}' OR '1'='1`,
    '\0',
  ])('the entry %j → 404', async (id) => {
    const res = await get(`/${encodeURIComponent(id)}`);
    expect([res.status, res.body]).toEqual([404, NOT_FOUND]);
  });

  it('the first and the last days a date can name', async () => {
    expect((await list({ from: '0001-01-01', to: '9999-12-31' })).total).toBe(30);
    expect((await list({ to: '0001-01-01' })).total).toBe(0);
    expect((await list({ from: '9999-12-31' })).total).toBe(0);
  });
});

describe('read-only (NFR-14, TC-SEC-07)', () => {
  it('PUT, PATCH, DELETE and POST do not exist on both paths, for any role', async () => {
    const before = (await suite.db.query('SELECT * FROM decision_log_entry ORDER BY entry_id'))
      .rows;
    for (const role of ['manager', 'dispatcher', 'admin'] as const)
      for (const method of ['put', 'patch', 'delete', 'post'] as const)
        for (const path of ['', `/${SAMPLE_ENTRY}`]) {
          const res = await suite
            .http()
            [method](`/api/v1/decisions${path}`)
            .set(CSRF_HEADER, CSRF_VALUE)
            .set('Cookie', await suite.loginAs(role))
            .send({ note: 'changed' });
          expect([res.status, res.body], `${method} ${path}`).toEqual([404, NOT_FOUND]);
        }
    const after = (await suite.db.query('SELECT * FROM decision_log_entry ORDER BY entry_id')).rows;
    expect(after).toEqual(before);
  });

  it('without a session: 401 on both', async () => {
    for (const path of ['', `/${SAMPLE_ENTRY}`]) {
      const res = await suite.http().get(`/api/v1/decisions${path}`);
      expect([res.status, res.body.error.code]).toEqual([401, 'ERR-AUTH-05']);
    }
  });
});

describe('days are Tunis days (SDD 6.5)', () => {
  it('the first and the last moment of a day are in it, their neighbours are not', async () => {
    const at = {
      lastOfBefore: '2026-12-09T22:59:59.999Z',
      first: '2026-12-09T23:00:00.000Z', // 10 Dec 00:00 in Tunis
      last: '2026-12-10T22:59:59.999Z', // 10 Dec 23:59
      firstOfAfter: '2026-12-10T23:00:00.000Z',
    };
    await addEntries(
      suite.db,
      Object.values(at).map((decided_at) => ({ decided_at })),
    );
    const moments = async (query: Filters) => (await list(query)).items.map((i) => i.decided_at);
    expect(await moments({ from: '2026-12-10', to: '2026-12-10' })).toEqual([at.last, at.first]);
    expect(await moments({ from: '2026-12-09', to: '2026-12-09' })).toEqual([at.lastOfBefore]);
    expect(await moments({ from: '2026-12-11', to: '2026-12-11' })).toEqual([at.firstOfAfter]);
    expect(await moments({ from: '2026-12-10' })).toEqual([at.firstOfAfter, at.last, at.first]);
    expect((await list({ to: '2026-12-09' })).total).toBe(31);
  });
});

describe('pages (SDD 5.6.1)', () => {
  const DAY = { from: '2026-12-20', to: '2026-12-20' };
  const MOMENTS = ['2026-12-20T10:00:00Z', '2026-12-20T11:00:00Z'];

  it('never overlap and lose nothing: 250 entries in two seconds, by 7, by 50 and by 200', async () => {
    // Two plan entries, and stations with several entries each, so that only the entry ID can order them.
    await addEntries(
      suite.db,
      Array.from({ length: 250 }, (_, i) => ({
        decided_at: MOMENTS[i % 2],
        ...(i < 4
          ? { scope: 'plan', station_id: null, stop_id: null }
          : { station_id: `ST0${String((i % 5) + 10)}` }),
      })),
    );
    const whole: DecisionListItem[] = [];
    for (const page of [1, 2]) whole.push(...(await list({ ...DAY, page, page_size: 200 })).items);
    expect(new Set(ids(whole)).size).toBe(250);
    const key = (i: DecisionListItem) =>
      [
        i.decided_at.includes('T11:') ? 0 : 1,
        i.scope === 'plan' ? 0 : 1,
        i.station_id,
        i.entry_id,
      ].join();
    expect(whole.map(key)).toEqual(whole.map(key).toSorted((a, b) => (a < b ? -1 : 1)));
    for (const page_size of [7, 50]) {
      const paged: DecisionListItem[] = [];
      for (let page = 1; page <= Math.ceil(250 / page_size); page++) {
        const answer = await list({ ...DAY, page, page_size });
        expect([answer.page, answer.page_size, answer.total]).toEqual([page, page_size, 250]);
        paged.push(...answer.items);
      }
      expect(ids(paged)).toEqual(ids(whole));
    }
  });

  it('a page after the last one is empty, with the right total', async () => {
    for (const page of [2, 6, 1_000_000, Number.MAX_SAFE_INTEGER])
      expect(await list({ page, page_size: 200, type: 'modified' })).toEqual({
        items: [],
        page,
        page_size: 200,
        total: 7,
      });
  });
});
