// Turns the files of one k6 run (perf/run.sh) into tables: result.json and result.md, and the summary of the GitHub
// job. The numbers of docs/performance-report.md come from these files. node perf/report.mjs perf/results/load
import { appendFileSync, createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';

const folder = process.argv[2];
const scenario = basename(folder);
const file = (name) => `${folder}/${name}`;
const rowsOf = (name) =>
  existsSync(file(name))
    ? readFileSync(file(name), 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => l.split(','))
    : [];

// Every request: when, how long, its name, its phase and its status. No field of ours holds a comma.
const requests = [];
/** How many answers of a kind were refused by a rule: venzini.js knows it by the error code. */
const refusals = new Map();
const kind = (r) => `${r.name}|${r.phase}|${r.status}`;
let head;
const lines = createInterface({
  input: createReadStream(file('requests.csv.gz')).pipe(createGunzip()),
});
for await (const line of lines) {
  const cells = line.split(',');
  if (!head) {
    head = Object.fromEntries(cells.map((c, i) => [c, i]));
    continue;
  }
  const metric = cells[head.metric_name];
  if (metric !== 'http_req_duration' && metric !== 'refused_by_a_rule') continue;
  const phase = /phase=([^&]*)/.exec(cells[head.extra_tags])?.[1] ?? '?';
  if (phase === 'setup' || phase === 'end') continue;
  const request = {
    at: Number(cells[head.timestamp]),
    ms: Number(cells[head.metric_value]),
    name: cells[head.name],
    phase,
    status: Number(cells[head.status]),
  };
  if (metric === 'http_req_duration') requests.push(request);
  else refusals.set(kind(request), (refusals.get(kind(request)) ?? 0) + 1);
}
for (const r of requests) {
  const left = refusals.get(kind(r)) ?? 0;
  r.refused = left > 0;
  if (r.refused) refusals.set(kind(r), left - 1);
}

const quantile = (sorted, q) =>
  sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
const isError = (r) => ![200, 201].includes(r.status) && !r.refused;

function numbers(list) {
  const ms = Float64Array.from(list, (r) => r.ms).sort();
  let first = Infinity;
  let last = -Infinity;
  for (const { at } of list) {
    first = Math.min(first, at);
    last = Math.max(last, at);
  }
  const errors = list.filter(isError);
  const by = {};
  for (const { status } of errors) by[status] = (by[status] ?? 0) + 1;
  return {
    requests: list.length,
    per_second: Number((list.length / Math.max(1, last - first + 1)).toFixed(1)),
    median_ms: Math.round(quantile(ms, 0.5)),
    p95_ms: Math.round(quantile(ms, 0.95)),
    max_ms: Math.round(quantile(ms, 1)),
    errors: errors.length,
    errors_pct: Number(((100 * errors.length) / Math.max(1, list.length)).toFixed(3)),
    errors_by_status: by,
    refused: list.filter((r) => r.refused).length,
    from: first,
    to: last,
  };
}

function grouped(key) {
  const all = new Map();
  for (const r of requests) {
    if (!all.has(r[key])) all.set(r[key], []);
    all.get(r[key]).push(r);
  }
  return Object.fromEntries([...all].map(([k, list]) => [k, numbers(list)]));
}

/** "123.4MiB / 512MiB" in MB. */
function megabytes(text) {
  const [, n, unit] = /([\d.]+)\s*([KMG])i?B/.exec(text) ?? [0, 0, 'M'];
  return Number(n) * { K: 1 / 1024, M: 1, G: 1024 }[unit];
}
const samples = rowsOf('containers.csv').map(([at, name, cpu, memory]) => ({
  at: Number(at),
  name: name.replace(/^venzini-perf-|-1$/g, ''),
  cpu: Number.parseFloat(cpu),
  mb: megabytes(memory),
}));
const connections = rowsOf('connections.csv').map((r) => r.map(Number));
function machine(from, to) {
  const inside = (at) => at >= from && at <= to;
  const out = {};
  for (const name of ['api', 'db', 'web']) {
    const own = samples.filter((s) => s.name === name && inside(s.at));
    const cpu = own.map((s) => s.cpu).sort((a, b) => a - b);
    out[name] = {
      cpu_median_pct: Math.round(quantile(cpu, 0.5)),
      cpu_max_pct: Math.round(quantile(cpu, 1)),
      memory_max_mb: Math.round(Math.max(0, ...own.map((s) => s.mb))),
    };
  }
  const own = connections.filter(([at]) => inside(at));
  out.connections = {
    open_max: Math.max(0, ...own.map((c) => c[1])),
    busy_max: Math.max(0, ...own.map((c) => c[2])),
    waiting_for_a_lock_max: Math.max(0, ...own.map((c) => c[3])),
  };
  return out;
}

const phases = grouped('phase');
for (const p of Object.values(phases)) p.machine = machine(p.from, p.to);

/**
 * After the spike: the first 5 s from which three slices in a row are as fast as before it (p95 + 20%, at least 50 ms).
 * Counted from the moment the users begin to leave, each request at its start: k6 writes the time of its end.
 */
function recovery() {
  const { before, spike } = phases;
  if (!before || !spike) return undefined;
  const limit = Math.max(before.p95_ms * 1.2, before.p95_ms + 50);
  const begin = (r) => r.at - r.ms / 1000;
  const after = requests.filter((r) => r.phase === 'after');
  const left = after.reduce((least, r) => Math.min(least, begin(r)), Infinity);
  const slices = [];
  for (const r of after) (slices[Math.floor((begin(r) - left) / 5)] ??= []).push(r.ms);
  const p95 = Array.from(slices, (s) =>
    Math.round(
      quantile(
        (s ?? []).sort((a, b) => a - b),
        0.95,
      ),
    ),
  );
  const slice = p95.findIndex(
    (_, i) => i + 2 < p95.length && p95.slice(i, i + 3).every((v) => v <= limit),
  );
  return {
    normal_p95_limit_ms: Math.round(limit),
    seconds: slice < 0 ? null : slice * 5,
    p95_each_5_s: p95,
  };
}

const total = numbers(requests.filter((r) => r.phase !== 'greedy'));
const text = (name) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8') : '');
const tables = (name) =>
  new Map(rowsOf(name).map(([t, rows, bytes]) => [t, [Number(rows), Number(bytes)]]));
const before = tables('tables-before.csv');
const result = {
  scenario,
  machine: text('machine.txt').trim().split('\n'),
  total: { ...total, machine: machine(total.from, total.to) },
  phases,
  endpoints: grouped('name'),
  recovery: recovery(),
  containers: rowsOf('restarts.csv').map(([name, restarts, oom, status]) => ({
    name,
    restarts: Number(restarts),
    oom,
    status,
  })),
  api_errors_in_the_log: text('api-errors.log').split('\n').filter(Boolean).length,
  tables: [...tables('tables-after.csv')]
    .map(([table, [rows, bytes]]) => ({
      table,
      rows_added: rows - (before.get(table)?.[0] ?? 0),
      kb_added: Math.round((bytes - (before.get(table)?.[1] ?? 0)) / 1024),
    }))
    .filter((t) => t.rows_added !== 0 || t.kb_added !== 0),
  said: text('k6.log').match(/(LIMITS|SLOW) .*?(?=" source=|\n|$)/g) ?? [],
};
// The memory of the API along a long run, each quarter of it.
const quarter = (total.to - total.from) / 4;
result.api_memory_each_quarter_mb = [0, 1, 2, 3].map((q) => {
  const own = samples
    .filter(
      (s) =>
        s.name === 'api' &&
        s.at >= total.from + q * quarter &&
        s.at < total.from + (q + 1) * quarter,
    )
    .map((s) => s.mb)
    .sort((a, b) => a - b);
  return Math.round(quantile(own, 0.5));
});
writeFileSync(file('result.json'), JSON.stringify(result, null, 2));

const row = (label, n) =>
  `| ${label} | ${n.requests} | ${n.per_second} | ${n.median_ms} | ${n.p95_ms} | ${n.max_ms} | ${n.errors} (${n.errors_pct}%) ${Object.entries(
    n.errors_by_status,
  )
    .map(([s, c]) => `${s}: ${c}`)
    .join(', ')} | ${n.refused} |`;
const table = (first, all) => [
  `| ${first} | Requests | Per second | Median ms | p95 ms | Max ms | Errors | Refused by a rule |`,
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...Object.entries(all).map(([k, n]) => row(k, n)),
];
const md = [
  `### ${scenario}`,
  '',
  ...result.machine.map((l) => `- ${l}`),
  '',
  ...table('Phase', { ...phases, all: total }),
  '',
  '| Phase | API processor (median, max; 200% = full) | API memory MB | Database processor (150% = full) | Database memory MB | nginx processor (50% = full) | Connections open, busy, waiting for a lock (10 = full) |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...Object.entries(phases).map(
    ([k, { machine: m }]) =>
      `| ${k} | ${m.api.cpu_median_pct}%, ${m.api.cpu_max_pct}% | ${m.api.memory_max_mb} | ${m.db.cpu_median_pct}%, ${m.db.cpu_max_pct}% | ${m.db.memory_max_mb} | ${m.web.cpu_median_pct}%, ${m.web.cpu_max_pct}% | ${m.connections.open_max}, ${m.connections.busy_max}, ${m.connections.waiting_for_a_lock_max} |`,
  ),
  '',
  ...table('Request', result.endpoints),
  '',
  ...(result.recovery
    ? [
        `After the spike: normal again (p95 ≤ ${result.recovery.normal_p95_limit_ms} ms) after ${result.recovery.seconds ?? 'more than the test'} s. p95 of each 5 s: ${result.recovery.p95_each_5_s.join(', ')}`,
        '',
      ]
    : []),
  `Containers: ${result.containers.map((c) => `${c.name.replace(/^\//, '')} ${c.status}, ${c.restarts} restarts, out of memory: ${c.oom}`).join('; ')}. Errors in the log of the API: ${result.api_errors_in_the_log}.`,
  `API memory, median of each quarter of the run: ${result.api_memory_each_quarter_mb.join(', ')} MB.`,
  '',
  ...result.said.map((s) => `- \`${s.replaceAll('\\"', '"')}\``),
  '',
].join('\n');
writeFileSync(file('result.md'), md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
console.log(md);
