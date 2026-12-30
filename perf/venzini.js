/* global __ENV */
// The k6 scenarios of P8-T5 (docs/phase-8-plan.md, 4.2), run by perf/run.sh through nginx on HTTPS:
//   k6 run -e SCENARIO=load perf/venzini.js
// Each virtual user is one test account, logged in once, with one request every 0.7 to 1.3 s: under the 90 a minute
// of the plan, and under our own limit of 120, which stays as it is. A 429 therefore counts as an error.
// 70% reads, 20% resources and trips, 10% edits and new plans. No approvals: each one closes a day for ever.
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Rate } from 'k6/metrics';

const SCENARIO = __ENV.SCENARIO || 'smoke';
const BASE = `${__ENV.BASE_URL}/api/v1`;
const DAYS = [3, 4, 5, 6, 7, 8, 9].map((d) => `2026-11-0${d}`);

/** Users over time: [phase, seconds, users]; a change of users takes the `ramp` seconds before it. */
const SHAPES = {
  smoke: { phases: [['2 users', 60, 2]] },
  load: { phases: [['20 users', 720, 20]] },
  stress: { ramp: 5, phases: [20, 40, 60, 80, 100].map((n) => [`${n} users`, 180, n]) },
  spike: {
    ramp: 10,
    phases: [
      ['before', 120, 10],
      ['spike', 70, 100],
      ['after', 170, 10],
    ],
  },
  soak: { phases: [['20 users', 4 * 3600, 20]] },
  limits: { phases: [['others', 160, 10]] },
  slow: { phases: [] },
};
const shape = SHAPES[SCENARIO];
const MOST = Math.max(1, ...shape.phases.map(([, , users]) => users));
const GREEDY = 10;
const ACCOUNTS = SCENARIO === 'limits' ? 12 : MOST;

const stages = shape.phases.flatMap(([, seconds, users], i) => {
  const ramp = i === 0 ? 0 : shape.ramp;
  return [
    ...(ramp ? [{ duration: `${ramp}s`, target: users }] : []),
    { duration: `${seconds - ramp}s`, target: users },
  ];
});

const scenarios = {
  smoke: null,
  limits: {
    greedy: {
      executor: 'per-vu-iterations',
      vus: 1,
      iterations: 1,
      exec: 'greedy',
      maxDuration: '4m',
    },
  },
  slow: {
    slow: {
      executor: 'per-vu-iterations',
      vus: 1,
      iterations: 10,
      exec: 'slowPlan',
      maxDuration: '15m',
    },
  },
}[SCENARIO];

export const options = {
  setupTimeout: '20m',
  insecureSkipTLSVerify: true, // the certificate is home-made
  discardResponseBodies: false,
  summaryTrendStats: ['med', 'p(95)', 'max', 'count'],
  scenarios: {
    ...(shape.phases.length > 0 && {
      users: {
        executor: 'ramping-vus',
        startVUs: shape.phases[0][2],
        stages,
        gracefulRampDown: '5s',
        gracefulStop: '30s',
      },
    }),
    ...scenarios,
  },
  // The API is dead: the run stops by itself, and its report is kept.
  thresholds: {
    'wrong_answers{scenario:users}': [
      { threshold: 'rate<0.5', abortOnFail: true, delayAbortEval: '2m' },
    ],
  },
};
// These two check exact answers (QA-P8-02): one wrong answer is a red run.
if (shape.phases.length === 0) options.thresholds = { checks: ['rate==1'] };
// The smoke test proves that the script is right: one wrong answer is a red run.
if (SCENARIO === 'smoke') options.thresholds['wrong_answers{scenario:users}'].push('rate==0');

/**
 * The edits are drawn at random, so a rule may refuse one: fewer litres on a tanker that the last moves loaded too
 * full, or no feasible plan. Known by the error code; any other answer than 200 or 201 is a wrong one.
 */
const REFUSALS = {
  'ERR-VAL-05a': [400, /^API-13 quantity$/],
  // Also the plan that a very slow computer can't finish in time (`slowPlan`).
  'ERR-PLAN-03': [422, /^API-(13 |11 slow$)/],
};
const wrongAnswers = new Rate('wrong_answers');
/** Read by report.mjs, which counts every other refusal as an error. */
const refusedByRule = new Counter('refused_by_a_rule');

function isRefusedByRule(res, name) {
  if (res.status !== 400 && res.status !== 422) return false;
  let code;
  try {
    code = res.json('error.code');
  } catch {
    return false; // not an answer of the API
  }
  const [status, requests] = REFUSALS[code] || [];
  return res.status === status && requests.test(name);
}

function phaseNow() {
  let left = (Date.now() - exec.scenario.startTime) / 1000;
  for (const [name, seconds] of shape.phases) {
    if (left < seconds) return name;
    left -= seconds;
  }
  return 'end';
}

function send(user, method, path, name, body, phase = phaseNow()) {
  const res = http.request(method, `${BASE}${path}`, body ? JSON.stringify(body) : null, {
    headers: {
      Cookie: `vz_session=${user.session}`,
      'X-Requested-With': 'venzini',
      'Content-Type': 'application/json',
    },
    tags: { name, phase },
    timeout: '80s',
  });
  const refused = isRefusedByRule(res, name);
  if (refused) refusedByRule.add(1, { name, phase, status: String(res.status) });
  wrongAnswers.add(!refused && res.status !== 200 && res.status !== 201, { name, phase });
  return res;
}

/** Even accounts are managers, odd ones dispatchers. The first 7 of each have a delivery day of their own. */
const account = (i) => ({
  login: `perf.${String(i + 1).padStart(3, '0')}`,
  role: i % 2 === 0 ? 'manager' : 'dispatcher',
  day: i < 14 ? DAYS[Math.floor(i / 2)] : null,
});

/** Resources and a plan for each day. */
function prepareDays(users) {
  const dispatcher = users[1] || users[0];
  if (dispatcher.role === 'dispatcher') {
    const first = send(dispatcher, 'GET', `/resources/${DAYS[0]}`, 'setup', null, 'setup').json();
    const all = {
      tankers: first.tankers.map((t) => ({ tanker_id: t.tanker_id, available: true })),
      drivers: first.drivers.map((d) => ({ driver_id: d.driver_id, available: true })),
      stock: first.stock.map((s) => ({ ...s, stock_l: s.stock_l + 1 })),
    };
    for (const day of DAYS) {
      const res = send(dispatcher, 'PUT', `/resources/${day}`, 'setup', all, 'setup');
      if (res.status !== 200) exec.test.abort(`resources ${day}: ${res.status} ${res.body}`);
    }
  }
  // Each day has its plan from the start, so a read always finds one. Not by the account that will go over its limits.
  const managers = users.filter(
    (u, i) => u.role === 'manager' && !(SCENARIO === 'limits' && i === GREEDY),
  );
  if (SCENARIO !== 'slow')
    DAYS.slice(0, users.length > 2 ? DAYS.length : 1).forEach((delivery_day, i) => {
      const res = send(
        managers[i % managers.length],
        'POST',
        '/plans',
        'setup',
        { delivery_day },
        'setup',
      );
      if (res.status !== 201) exec.test.abort(`plan ${delivery_day}: ${res.status} ${res.body}`);
    });
}

/** Every account logs in once, 9 a minute (our limit is 10) */
export function setup() {
  const users = [];
  for (let i = 0; i < ACCOUNTS; i++) {
    if (i > 0) sleep(60 / 9);
    const user = account(i);
    const res = http.post(
      `${BASE}/auth/login`,
      JSON.stringify({ login: user.login, password: __ENV.DEMO_PASSWORD }),
      {
        headers: { 'X-Requested-With': 'venzini', 'Content-Type': 'application/json' },
        tags: { name: 'login', phase: 'setup' },
      },
    );
    const cookie = (res.cookies.vz_session || [])[0];
    if (!cookie) exec.test.abort(`login ${user.login}: ${res.status}`);
    users.push({ ...user, session: cookie.value });
  }
  prepareDays(users);
  return users;
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** What this virtual user remembers: the plan of its day, and when it last made one. */
const mine = { plan: null, madeAt: 0, stock: 0 };

function read(user) {
  if (user.role === 'dispatcher')
    return Math.random() < 0.5
      ? send(user, 'GET', '/forecasts/totals?level=warehouse&fuel=DIESEL', 'API-19 totals')
      : send(user, 'GET', '/decisions?page=1&page_size=50', 'API-17 history');
  const n = Math.random();
  if (n < 0.25) return send(user, 'GET', '/network', 'API-09 network');
  if (n < 0.5) {
    const station = `ST0${String(1 + Math.floor(Math.random() * 16)).padStart(2, '0')}`;
    return send(user, 'GET', `/forecasts?station=${station}&fuel=DIESEL`, 'API-10 forecast');
  }
  if (n < 0.75) return send(user, 'GET', `/plans?day=${user.day || pick(DAYS)}`, 'API-P2 plan');
  return send(user, 'GET', '/decisions?page=1&page_size=50', 'API-17 history');
}

function resources(user) {
  const n = Math.random();
  if (user.role === 'dispatcher' && user.day && n < 0.1) {
    mine.stock = (mine.stock + 1) % 1000;
    const body = {
      tankers: [],
      drivers: [],
      stock: [{ warehouse_id: 'WH-RIV', fuel_type_id: 'DIESEL', stock_l: 90000 + mine.stock }],
    };
    return send(user, 'PUT', `/resources/${user.day}`, 'API-07 save resources', body);
  }
  if (n < 0.6) return send(user, 'GET', `/resources/${pick(DAYS)}`, 'API-06 resources');
  return send(user, 'GET', '/trips?day=2026-11-01', 'API-P3 trips');
}

/** A quantity, a move to another trip of the same warehouse, or a reorder, drawn from the plan as it is now. */
function someEdit({ plan, routes }) {
  const from = pick(routes.filter((r) => r.stops.length > 0));
  const stop = pick(from.stops);
  const near = routes.filter(
    (r) => r.route_id !== from.route_id && r.home_warehouse_id === from.home_warehouse_id,
  );
  const base = { expected_version: plan.version, stop_id: stop.stop_id };
  const n = Math.random();
  let body;
  let name = 'API-13 reorder or move';
  if (n < 0.2) {
    const q = pick(stop.quantities);
    name = 'API-13 quantity';
    body = {
      ...base,
      kind: 'quantity',
      fuel_type_id: q.fuel_type_id,
      litres: Math.round((q.final_l * 0.9) / 100) * 100,
      confirm_replace_route_edits: true,
    };
  } else if (n < 0.4 && near.length > 0) {
    const to = pick(near);
    body = { ...base, kind: 'move', to_route_id: to.route_id, position: 1 };
  } else {
    body = { ...base, kind: 'reorder', position: (stop.stop_order % from.stops.length) + 1 };
  }
  return { name, body };
}

/** A reorder, a move or a quantity of the manager's own day; a new plan at most every 15 s (our limit is 6 a minute). */
function edit(user) {
  const mayMake = Date.now() - mine.madeAt > 15_000;
  if (!mine.plan && !mayMake) return read(user);
  if (!mine.plan || (Math.random() < 0.1 && mayMake)) {
    mine.madeAt = Date.now();
    const res = send(user, 'POST', '/plans', 'API-11 new plan', { delivery_day: user.day });
    mine.plan = res.status === 201 ? JSON.parse(res.body) : null;
    return;
  }
  const { name, body } = someEdit(mine.plan);
  const res = send(user, 'POST', `/plans/${mine.plan.plan.plan_id}/edits`, name, body);
  if (res.status === 200) mine.plan = JSON.parse(res.body);
  // Refused: the plan stays as it is.
  else if (![400, 422].includes(res.status)) mine.plan = null;
}

export default function (users) {
  const start = Date.now();
  let index = (exec.vu.idInTest - 1) % users.length;
  // Account 11 belongs to the greedy user alone.
  if (SCENARIO === 'limits' && index === GREEDY) index = 11;
  const user = users[index];
  const editors = Math.min(7, Math.ceil(exec.instance.vusActive / 2));
  // 10% of all requests come from the managers who have a day; 20% are resources and trips.
  // The smoke test edits more: it is there to see that the script is right.
  const wanted = SCENARIO === 'smoke' ? 0.35 : 0.1;
  const share = Math.min(0.9, (wanted * exec.instance.vusActive) / editors);
  if (user.role === 'manager' && user.day && Math.random() < share) edit(user);
  else if (Math.random() < 0.2 / 0.9) resources(user);
  else read(user);
  sleep(Math.max(0, 0.7 + Math.random() * 0.6 - (Date.now() - start) / 1000));
}

/** Goes over each of our limits on purpose, beside 10 normal users who must notice nothing. */
export function greedy(users) {
  const user = users[GREEDY];
  const count = (n, ask) => {
    const seen = {};
    for (let i = 0; i < n; i++) {
      const { status } = ask();
      seen[status] = (seen[status] || 0) + 1;
    }
    return seen;
  };
  const reads = count(130, () => send(user, 'GET', '/me', 'over the limit', null, 'greedy'));
  sleep(62);
  const plans = count(8, () =>
    send(user, 'POST', '/plans', 'over the limit', { delivery_day: DAYS[6] }, 'greedy'),
  );
  const logins = count(12, () =>
    http.post(
      `${BASE}/auth/login`,
      JSON.stringify({ login: 'nobody', password: 'wrong-password' }),
      {
        headers: { 'X-Requested-With': 'venzini', 'Content-Type': 'application/json' },
        tags: { name: 'over the limit', phase: 'greedy' },
      },
    ),
  );
  console.log(`LIMITS ${JSON.stringify({ reads, plans, logins })}`);
  check(null, {
    '130 reads: 120 pass': () => reads[200] === 120 && reads[429] === 10,
    '8 new plans: 6 pass': () => plans[201] === 6 && plans[429] === 2,
    '12 logins: 10 are checked': () => logins[401] === 10 && logins[429] === 2,
  });
}

/** Plans on a very slow computer (perf/run.sh gives the API a fraction of a processor): a plan or its own error. */
export function slowPlan(users) {
  const start = Date.now();
  const res = send(users[0], 'POST', '/plans', 'API-11 slow', { delivery_day: DAYS[0] }, 'slow');
  const body = res.json();
  const said = res.status === 201 ? `time_limited=${body.plan.time_limited}` : JSON.stringify(body);
  console.log(`SLOW ${res.status} after ${Date.now() - start} ms: ${said}`);
  check(res, {
    'a plan or its own error, never a 500': (r) =>
      r.status === 201 || (r.status === 422 && body.error.code === 'ERR-PLAN-03'),
  });
  sleep(Math.max(0, 11 - (Date.now() - start) / 1000));
}
