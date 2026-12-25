# Security review – Phase 6

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| firewall | 6 | 25 Dec 2026 | bee7777 |

| Metric | Value |
| ------ | ----- |
| Findings by severity | High 0 / Medium 0 / Low 4 |
| Secrets found | 0 |

Scope: `git diff 9ffc67e...bee7777`, plus the code it calls (guards, exception filter, logging, Prisma
service, day lock, the P2-T4 triggers). Sources: SDD 5.6.4, 5.10.2, 5.10.3, 5.11.2, 6.1.1. This is a review
by reading: no request was sent and no test was run (see "Not checked").

## Findings

### SEC-P6-01 – A NUL character in an ID answers 500 on two routes, and is fixed route by route (known item)

- **Severity:** Low
- **Where:** `apps/api/src/routing/plan.service.ts:121`, `apps/api/src/resources/trips.controller.ts:57`,
  `apps/api/src/admin/stations.controller.ts:78`
- **Evidence:** the plan route has its own check, `if (planId.includes('\0')) throw new VenziniError('ERR-API-01');`.
  The trip and station routes take a plain `@Param` string and give it to PostgreSQL, which refuses it: 500
  ERR-SYS-01 (`docs/backlog.md:288`). `PATCH /users/:id` is safe: it accepts only UUIDs
  (`apps/api/src/admin/user.service.ts:25`).
  The same cause probably exists in one body field: `LoginRequest.login` is only `z.string().min(3).max(40)`
  (`packages/contracts/src/auth.ts:6`) and goes to a query before the attempt is recorded
  (`apps/api/src/auth/auth.service.ts:83`). Not tested; it would be a 500 without a session, limited to 10 per
  minute per IP.
- **Why it matters:** OWASP A04/A09. No data is read, changed or leaked: the value is a bound parameter, the
  answer has the general text, and both PATCH routes need a session with the right role. The cost is false
  "unexpected error" lines, and each new `:id` route of Phase 7 can forget the check.
- **Suggested fix:** one parameter decorator in `apps/api/src/core/validation` (for example `@PathId('id')`)
  that answers 404 ERR-API-01 unless the ID has 1 to 40 letters, digits or hyphens. Use it on the four ID
  routes and remove the check in `PlanService`. Add `%00` to the path payloads of
  `apps/api/test/api/security-attacks.e2e-spec.ts:43`, which run on every route with an ID. Refuse control
  characters in `LoginRequest.login` too, after a test confirms the fault.
- **When:** fix now. It is small, and Phase 7 adds more routes with an ID.

### SEC-P6-02 – A badly encoded path ID (`%FF`) answers 500 before the session check

- **Severity:** Low
- **Where:** `apps/api/src/core/errors/exception.filter.ts:69`
- **Evidence:** for an ID such as `/plans/%FF`, Express fails to decode the path and Nest turns that into a
  `BadRequestException` (400) (`express-adapter.js:626` of `@nestjs/platform-express`). The filter only maps
  two statuses, `if (exception.getStatus() === 404)` and `=== 429`; anything else falls to line 75, status 500
  ERR-SYS-01, logged at `error` with its stack. The path is decoded while the route is matched, so before the
  guards: no session is needed and the rate limit does not count it. Every route with an ID is affected,
  including the new `GET /plans/:id`, so its `%00` fix does not cover this. Found by reading, not by a request.
- **Why it matters:** OWASP A04/A09. Nothing leaks (general text only), but anyone who can reach the API can
  write any number of error lines with a stack, which fills the logs and hides real errors.
- **Suggested fix:** in `resolve()`, map a 400 `HttpException` whose cause is a `URIError` to 404 ERR-API-01.
  A decorator cannot do it, because it runs after the decoding. Add `%FF`, sent raw, to the attack tests, with
  and without a session.
- **When:** fix now, together with SEC-P6-01: a few lines in one file, and the two together cover every path ID.

### SEC-P6-03 – The plan queue has no length limit, and only the calculation has a time limit

- **Severity:** Low
- **Where:** `apps/api/src/routing/plan-queue.ts:14`, `apps/api/src/routing/plan.service.ts:115`
- **Evidence:** `run()` adds every job to one chain (`this.last.then(...)`) with no maximum length, no maximum
  wait and no share per user; a job whose client has gone still runs. All managers and all days share it.
  One user may send 6 requests per minute (`rate-limit.ts:15`):
  - normal case: about 0.4 s per plan (`docs/ai-evaluation.md:285`), so about 2.5 s of waiting for the others;
  - every plan stopped by the 8 s limit: about 48 s;
  - worker never answering: 13 s each (8 s + 5 s), 78 s of work per minute, so the queue grows and one user
    does block the others. With the highest setting (25 s) it is 30 s each.

  Also, the time limit covers `solver.solve()` only. The reads outside a transaction (`firstDay()`, line 141;
  `latestForecasts`, line 154) have none, and `prisma.service.ts:64` sets only a connection timeout. One query
  that never returns would hold the queue, and the shutdown (`plan-queue.ts:30`), until a restart.
- **Why it matters:** OWASP A04 (resource use). SDD 5.10.3 asks for exactly this design ("Requests queue
  instead of overloading the CPU", 6 per minute per user), the route is manager only, and the bad cases need a
  worker or database fault. So it is a robustness gap, not an attack open today.
- **Suggested fix:** at most one waiting or running generation per user, a small total limit (for example 10)
  and a refusal above it; and a `query_timeout` or `statement_timeout` on the database pool.
- **When:** later, in Phase 8 with the proxy waiting time already noted (`docs/backlog.md:284`). The normal wait
  is short, and the refusal needs an error code the SDD does not define, so the user must decide it. Phase 7
  re-plans should be checked against this, because they will use the same worker.

### SEC-P6-04 – The routing worker has no memory limit of its own

- **Severity:** Low
- **Where:** `apps/api/src/routing/plan-worker-starter.ts:11`
- **Evidence:** `new Worker(join(__dirname, 'plan-worker.js'), { workerData: job, env: {} })` sets no
  `resourceLimits`. The worker lives in the API process, whose container has 512 MB (`docker-compose.yml:62`).
- **Why it matters:** `plan-solver.ts:15` says a crash "never reaches the next plan". That holds for an
  exception or an endless loop, but not for memory: if the worker uses too much, Docker can stop the whole API,
  for every user. Unlikely today: at most 192 MB was measured (`docs/ai-evaluation.md:297`), and the size
  of the problem comes from stored data, not from the request.
- **Suggested fix:** set `resourceLimits: { maxOldGenerationSizeMb: … }`, so that too much memory ends the worker
  only (500 ERR-SYS-01), with a test. Choose the value from a measurement on the 100-station case.
- **When:** later, in Phase 8 with the final container sizes. There is a wide margin now, and a value chosen
  without measuring could refuse valid plans.

## Checked and found fine

- **A01 roles:** API-11, API-12 and API-P2 are `['manager']` in `packages/contracts/src/rbac.ts:20`, `:21` and `:30`,
  as in SDD 6.1.1. Each handler has `@Roles`, behind the global default-deny guard. The three routes are in
  `route-cases.ts:92`, so the TC-SEC-01 matrix covers every role. A manager may read any plan by ID: the
  SDD has no ownership per manager.
- **CSRF:** the global `CsrfGuard` covers `POST /plans`; the two GET routes write nothing.
- **Rate limit:** `@RateLimit('plan')` gives 6 per minute, counted per user, not per session or IP; the 7th is
  429 (`plans-generate.e2e-spec.ts:407`). The guard order is CSRF, session, rate limit, role.
- **Input:** the body is a strict object with one real calendar day, limited to the 7 forecast days before the
  queue and again inside it. The query day uses the same type.
- **A03 injection:** the raw SQL (`plan.repository.ts:61`, `planning-input.repository.ts:47`, `day-lock.ts`)
  uses tagged templates with bound values. No shell command and no unsafe raw query in `apps/api/src`.
- **Errors:** a worker crash, no answer or a shutdown gives the general ERR-SYS-01 text; ERR-SYS-02 never names
  the broken rule. ERR-PLAN-01 names only missing resources, to a manager who may see them. Every answer
  goes through `PlanView.parse`.
- **A09 logs:** the OBS-L5 line and the `violations` hold IDs, litres and versions; no driver name, password,
  token or body. The user is on the request line with the same correlation ID, and in `plan.created_by`.
- **Worker thread:** a fixed file name, no value from the request except the checked day, plain data only, and
  `env: {}`, so the database password and JWT secret are not in its environment. It is always stopped before
  `solve()` ends; one worker at a time.
- **Races:** no transaction is open during the calculation. The write takes the day lock, then checks the day
  and the plan version again, so an approval or an edit is not lost. A waiting request holds no database
  connection.
- **Database rights and triggers:** the migration only adds three columns with defaults. No GRANT, no REVOKE and no
  trigger changes. The P2-T4 triggers still protect the new columns of a decided plan: they refuse any change
  of `plan` and `stop`, and compare whole rows on `route`.
- **Settings:** `ROUTING_SEED`, `ROUTING_MAX_EVALS` and `ROUTING_TIME_LIMIT_MS` are whole numbers with limits and safe
  defaults, checked at start. The highest time limit plus 5 s stays within 30 s. None is a secret.
- **A02, A07:** no change to passwords, sessions or tokens.
- **A05:** no change to CORS, Swagger or published ports. The migrate image keeps one more source file, the
  password hash settings, which hold no secret.
- **A06, A08:** no dependency, lockfile or CI change. The disabled Prisma migration lock is in the test helper only
  (`test-app.ts`), not in Docker or the seed.
- **A10 SSRF:** no outbound request in the new code.
- **Raw SQL in tests:** constant test data, not reachable from a request.
- **Secrets:** none. Only names of settings and the clearly fake `test-demo-password`, imported from the
  existing test helper.

## Not checked

- Nothing was run except `pnpm lint` and `pnpm typecheck` (both pass). SEC-P6-02 and the login part of
  SEC-P6-01 come from reading the code and need a test to confirm.
- The queue times are worked out from the settings and the measured speeds, not from a load test.
- No scan for known vulnerable packages (no network); no dependency changed in this phase.
- The prompt log and the fixtures were searched for secrets by keyword, not read in full.
