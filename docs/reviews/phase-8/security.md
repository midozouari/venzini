# Security review of the whole application – Phase 8

| Agent    | Phase | Date        | Commit reviewed                              |
| -------- | ----- | ----------- | -------------------------------------------- |
| firewall | 8     | 29 Dec 2026 | 6a0c06e (whole application)                  |
| firewall | 8     | 29 Dec 2026 | 474f7ac (second pass: only the changes since) |

## Second pass: the changes since 6a0c06e (commit 474f7ac)

| Metric               | Value                     |
| -------------------- | ------------------------- |
| Findings by severity | High 0 / Medium 0 / Low 2 |
| Secrets found        | 0                         |

Read: `git diff 6a0c06e...474f7ac` (57 files) and the code it touches. It is a review by reading: no test, build, scan or
request was run.

### The four fixes

| ID        | State | Proof |
| --------- | ----- | ----- |
| SEC-P8-01 | Fixed, but for the total size of the API log files (SEC-P8-05) | `nginx.conf:44-46,93`: 200 requests a second for each address, then 429; `docker-compose.yml:10-14`: 50 MB of Docker logs for `db`, `api` and `web`; test in `e2e/stack/outside.spec.ts` |
| SEC-P8-02 | Fixed | `auth.service.ts:87-101`: one check at a time for a login, in any case; the test sends 10 wrong passwords at once and expects 5, 5 and one `login.lockout` |
| SEC-P8-03 | Fixed, but for the health check at the end (SEC-P8-06) | `.zap/full.sh:80,93-105`, `.zap/full-report.mjs:8` |
| SEC-P8-04 | Fixed | `ci.yml:28` gives read access only; the tokens are set only on the two Snyk steps (79, 86) and the Sonar step (416). The other steps see only "is it there?" (39, 300) |

### New findings

#### SEC-P8-05 – The API log files have no limit across restarts, and a flood can push out the older security log

- **Severity:** Low
- **Where:** `apps/api/src/core/logging/logging.module.ts:75-82`
- **Evidence:** `size: '50m'` and `limit: { count: LOG_RETENTION_DAYS }`, under the comment "so the logs never fill the disk".
  1. Without `removeOtherLogFiles`, pino-roll removes only files that the running process made itself
     (`node_modules/pino-roll/lib/utils.js:206-211`; its list starts with the current file only, `pino-roll.js:98`). After each
     restart, the older files in the volume `venzini-api-logs` are never removed.
  2. `count: 90` counts files. With the new `size`, one day can take many files, so 90 is no longer a number of days. In one run
     the files can reach about 4.5 GB, then the oldest go first.
- **Why it matters:** OWASP A09, SDD 5.5.5 and 6.3 (application and security logs kept 90 days). Somebody without an account can
  still send 200 refused requests a second: by my estimate (three lines each) that fills 90 files in some hours, and
  removes the logins and lockouts of the days before. With restarts, the files also grow without a limit. Only this computer
  reaches the ports, hence Low.
- **Suggested fix:** set `removeOtherLogFiles: true`, so the limit also holds after a restart. Write the true rule ("90 files of
  50 MB, so 90 days in normal use") in the comments (here and `docker-compose.yml:92`) and in the known limits. To protect the
  security log from a flood, lower the nginx rate or write the security events to a file of their own. Add a test with
  old files already in the folder.

#### SEC-P8-06 – The full ZAP scan prints the health check at the end but does not use it

- **Severity:** Low
- **Where:** `.zap/full.sh:86`, `.zap/full.sh:93-105`
- **Evidence:** the script now fails on the time limit, a 5xx and an ended session. "Health at the end" (86) is only printed. In
  the parts `nobody …` there is no session to ask (102), so if nginx itself no longer answers (code 000, no line in its log),
  no check fails.
- **Why it matters:** OWASP A08. It is the part of the fix suggested in SEC-P8-03 that is missing. A weekly scan without a login
  could be green although Venzini had stopped. If only the API stops, nginx logs a 502 and the job does fail. The
  results in `docs/security-report.md` are not in doubt for this reason: it says that the health check answered 200.
- **Suggested fix:** also fail when `end.txt` has no line `Health at the end: 200`.

### Checked and found fine in this pass

- **nginx:** the flood limit counts `$binary_remote_addr`, which a client cannot forge; it is only on `/api/`, far above a page. The
  limits of the API stay behind it. `Cache-Control: no-store` is on every answer of `/api/`, errors included. Note: through
  the ports of Docker, all clients can appear as one address, so on a real server the limit may be shared by everybody.
- **Login search:** `literally` (`login-attempt.repository.ts:25`) escapes `\`, `%` and `_`, in both searches; they are the only
  case-insensitive searches of the API. The value stays a bound parameter, and the exact comparison after it is kept. Three
  tests cover a `\` in the middle, at the end, and with wildcards.
- **One password check at a time:** an error of one check does not block the next, the entry is removed after the last one, and the
  time is read when the check starts. It waits only for the same login. It holds for one API instance, as the comment says,
  like the rate limits.
- **Compose:** the API is now read-only, without rights (`cap_drop: ALL`, `no-new-privileges`), and writes only its log volume
  and `/tmp`. Ports still on `127.0.0.1`. Note: `db` does not have these settings.
- **Workflows:** no new secret, no `pull_request_target`, actions still pinned. In `zap.yml` the branch name goes into the
  shell through an environment variable, and `full.sh` refuses an unknown part; only somebody who can push may start it.
  `perf.yml` still uses a fixed list.
- **`.zap/`:** the session is masked and its plan file deleted. The login has its own part, under our limit; the limits are not raised.
- **Messages:** the shorter ERR-PLAN-03 text holds only dates. The new sentence of the approvals page is fixed text.
- **Tests:** they use fake values only (`wrong-password`), and the lock test cleans its own rows with constant SQL.
- **Packages:** one new development package, `@vitest/coverage-istanbul`, with an exact version, already used by the API.
- **Documents:** the installation guide asks for own passwords and a random `JWT_SECRET`, and gives no real value. Note: its
  `node:26-alpine` command has no digest, unlike the images of the project.
- **Secrets (0):** no token or private key pattern in the files at head; `.env.example`, `e2e/stack/test.env`, `.gitleaksignore` and
  the database roles did not change. The demo password in the documents is the public one.

### Not checked in this pass

- The results of the GitHub runs named in the reports were not opened.
- SEC-P8-05 comes from the code of pino-roll; a test should confirm it before the fix.

## First pass: the whole application (commit 6a0c06e)

| Metric               | Value                     |
| -------------------- | ------------------------- |
| Findings by severity | High 0 / Medium 0 / Low 4 |
| Secrets found        | 0                         |

This is item 26 of `docs/security-checklist.md`: one full review of the application, not only of the phase
(`git diff 5865dec...6a0c06e`). Read: `apps/api/src`, the migrations and the seed, the web client, login and page
policy, the contracts, Docker, nginx, the GitHub workflows, `perf/` and `.zap/`. Sources: SDD 5.5.5, 5.6.1, 6.1.1 to
6.1.4. It is a review by reading: only `pnpm lint` and `pnpm typecheck` were run (both pass). See "Not checked".

## Findings

### SEC-P8-01 – Requests refused before the rate limit are never counted, and each one is written to unlimited logs

- **Severity:** Low (Medium if Venzini is ever opened to a network)
- **Where:** `apps/api/src/auth/auth.module.ts:42-45`, `docker/web/nginx.conf:86`,
  `apps/api/src/core/logging/logging.module.ts:80`, `docker-compose.yml:55`
- **Evidence:** the guards run in the order CSRF, session, rate limit, role. `SessionGuard` throws its 401
  (`session.guard.ts:36`) and `CsrfGuard` its 403 (`csrf.guard.ts:40`), so `RateLimitGuard` never sees those requests.
  nginx has no request limit either. Each refused request writes three lines in the API (`session.refused` or
  `csrf.refused`, `request failed`, `request completed`), to stdout and to the log file, plus one in nginx. The log file
  is limited by number only (`limit: { count: LOG_RETENTION_DAYS }`), not by size, and no service in
  `docker-compose.yml` limits Docker's own logs. A token of an ended session also costs one database read each time.
- **Why it matters:** OWASP A04/A09. Somebody without an account can loop on `GET /api/v1/network`: no 429 ever comes, and
  the logs grow until the disk that also holds the database is full. Today only this computer can reach the ports
  (`127.0.0.1`), hence Low. It also makes item 12 of the checklist ("otherwise per IP") true for public routes only.
- **Suggested fix:** a `limit_req` per address in the `/api/` block of nginx, well above 120 a minute for each user behind
  one address, answering 429; and a size limit on the logs (`size` in `pinoRoll`, `logging: options: max-size, max-file` in
  Compose). Check that the k6 runs and the normal pages stay below it. Correct item 12.

### SEC-P8-02 – Wrong passwords sent at the same moment pass the lockout together

- **Severity:** Low
- **Where:** `apps/api/src/auth/auth.service.ts:84-103`
- **Evidence:** `verifyCredentials` reads the recent attempts (84), checks the lock (85), verifies the password (87) and
  only then records the attempt (95), with no lock or transaction around them. Requests sent together all read "no
  failure yet", so all of their passwords are checked. `lockIfNeeded` (103) also uses that old list
  (`[...recent, attempt]`), so none of them sees a 5th failure: the lock is not stored on the account, and neither
  `login.lockout` nor the count behind `alert.repeated_lockouts` is written. The next request is refused correctly,
  because the attempts are then read again.
- **Why it matters:** OWASP A07, NFR-21 (5 failures in 15 minutes). One address gets 10 tries instead of 5 (the login limit of
  10 a minute holds); many addresses together get 10 each in one burst. The lockout exists for exactly that second case.
  Argon2id and the 10-character rule keep the real risk small.
- **Suggested fix:** take a transaction-level advisory lock on the lowercased login for the read, the check and the record (as
  `user.repository.ts:81` does for accounts), or record the attempt before the password is verified. Add a test that sends
  10 wrong passwords at once: 5 answers ERR-AUTH-01, 5 answers ERR-AUTH-03, one `login.lockout`.

### SEC-P8-03 – The full ZAP scan can be green although it did not scan

- **Severity:** Low
- **Where:** `.zap/full.sh:69-78`, `.zap/full-report.mjs:7`, `.zap/full-report.mjs:27`
- **Evidence:** the exit code of ZAP is kept (`|| code=$?`) but is used only in the message for a missing report (75). When a
  report exists, an error of a job is ignored. The session is asked again at the end (78), but the answer is only
  printed: a 401 does not fail the job. `full-report.mjs` fails only on a finding of Medium or High, so a report with no
  site at all gives an empty table and exit code 0.
- **Why it matters:** OWASP A08. The scan is the proof of item 26. If the session of a role ends early, or ZAP reaches nothing,
  the run is green and `docs/security-report.md` would state something that was not tested.
- **Suggested fix:** fail when `code` is not 0, when the end status of a logged-in part is not 200, when the health check is not
  200, and when the report has no site of ours. Until then, read `end.txt` and `zap.log` of all 17 parts before using the
  results.

### SEC-P8-04 – The CI workflow does not limit its token, and gives the scanner secrets to every step of the job

- **Severity:** Low
- **Where:** `.github/workflows/ci.yml:28`, `.github/workflows/ci.yml:36`, `.github/workflows/ci.yml:293`
- **Evidence:** `perf.yml:24` and `zap.yml:27` have `permissions: contents: read`; `ci.yml` has no `permissions` at all, so its
  jobs get the default of the repository. `SNYK_TOKEN` (36) and `SONAR_TOKEN` (293) are set for the whole job, so
  `pnpm install`, knip and every test process can read them; only the Snyk and Sonar steps need them.
- **Why it matters:** OWASP A08. A dependency that turns bad runs inside the tests, and could read both tokens and use the
  GitHub token that the checkout leaves in the folder. The frozen lockfile, the blocked install scripts
  (`pnpm-workspace.yaml:6`) and the pinned actions make this unlikely, hence Low.
- **Suggested fix:** add `permissions: contents: read` at the top of `ci.yml`; give each token only to the steps that use it, with
  a job variable such as `HAS_SNYK: ${{ secrets.SNYK_TOKEN != '' }}` for the "skipped" steps.

## Earlier findings

| ID        | State | Proof |
| --------- | ----- | ----- |
| SEC-P2-01 | Fixed | same as SEC-P3-02 |
| SEC-P3-01 | Fixed | `config.schema.ts:100` refuses the example `JWT_SECRET`, in every mode |
| SEC-P3-02 | Fixed | `docker-compose.yml:51` and `docker-migrate.sh:17`: nothing is seeded unless `SEED_ON_START=true`; `.env.example:62` turns it on for the demo, with a warning |
| SEC-P3-03 | Fixed | actions pinned by commit, images by digest, in the three workflows, both Dockerfiles and `docker-compose.yml`; `.github/dependabot.yml:29-69` follows them |
| Phase 4   | –     | there was no finding |
| SEC-P5-01 | **Open, accepted as a known limit** | no purge job exists (`core.module.ts:13`); accepted in `docs/phase-8-plan.md:156` and `:381` for forecasts and login attempts. SDD 5.5.5 also asks for the purge of ended sessions (7 days) and undecided plans (30 days): the acceptance should name them too |
| SEC-P5-02 | **Open, accepted as a known limit** | `forecast-totals.ts:65` has no minimum group size; `docs/sdd-deviations.md:63`, `docs/phase-8-plan.md:104` |
| SEC-P6-01 | Fixed | `core/validation/id-param.ts:8`, used on every free-text path ID; user IDs must be UUIDs (`user.service.ts:136`) |
| SEC-P6-02 | Fixed | `exception.filter.ts:58` |
| SEC-P6-03 | Fixed | queue: `plan-queue.ts:25`; database: `prisma.service.ts:57-89`, tested with a locked table and a locked day (`database-time-limit.e2e-spec.ts`) |
| SEC-P6-04 | Fixed | `plan-worker-starter.ts:10,20`; `plans-worker.e2e-spec.ts:77` tests that the API lives on |
| SEC-P6-05 | Fixed | `noNul` in `contracts/src/common.ts:56`, used by the text fields of the requests |
| SEC-P7-01 | Accepted | `docs/sdd-deviations.md:129`; the queue still allows one calculation per user |
| SEC-P7-02 | Fixed | migration `20261227090000`, exact rights in `database-roles.e2e-spec.ts:119` |
| SEC-P7-03 | Fixed | `Id` with 40 characters at most (`common.ts:62`) in `plans.ts`, and `decisions.ts:27-28`. The older `ResourceId` (`resources.ts:47`) still has no maximum: harmless, it is only compared in memory (`resource-save.rules.ts:65`) under the 256 KB body limit |

SEC-P2-02 (the guard hook of the review agents) is about the review tools, not the application, and was not read again.

## Checked and found fine

- **A01 roles:** all 23 rows of `ENDPOINT_ACCESS` (`rbac.ts:9`) agree with SDD 6.1.1. Each of the 27 handlers in the
  controllers carries `@Roles` with its own endpoint ID; a route without it is refused (`roles.guard.ts:13`). A dispatcher
  asking for network totals gets 403 (`forecast.controller.ts:50`).
- **A01 database rights:** `venzini_app` cannot create anything, temporary tables included; the decision log, the forecasts and
  the plan edits are read and add only; it has no right on the migration history. No `SECURITY DEFINER`. The API
  container never gets the owner password.
- **A02 cryptography:** Argon2id (19 MiB, 2 passes, own salt); JWT with HS256 only, checked against the session row; TLS 1.2
  and 1.3 only; the certificate key is made on the computer, into a volume that nginx can only read.
- **A03 injection:** all raw SQL uses tagged templates or `Prisma.sql` with bound values; no `Unsafe` call, `Prisma.raw`,
  `eval` or shell command in our code of `apps/api/src`. Built SQL exists only in the seed scripts and `db-reset.ts`, from
  names in the code and the operator's own settings.
- **A03 XSS:** no `dangerouslySetInnerHTML`. The map icons (`NetworkMap.tsx:29`, `PlanMap.tsx:42`) take only a risk level, a
  number and fixed drawings. The pages allow no inline script and no eval.
- **A04 limits:** body 1 MB in nginx and 256 KB in the API; pages of 200 rows at most; one plan per user and 5 waiting. The new
  limits are set as described: PostgreSQL stops a query after 10 s, a transaction ends after 20 s, and a plan that is too
  slow or too large gives ERR-PLAN-03 instead of a 500. The worker gets an empty environment.
- **A05 settings:** only nginx has ports, on `127.0.0.1`; its container is read-only, without rights. Swagger and stack traces
  are off in production, CORS is off, hidden files and source maps answer 404. Note, not a finding: the `api` container
  runs as `node` but does not have the `read_only`, `cap_drop` and `no-new-privileges` of `web`; they are cheap to add.
- **A06 components:** frozen lockfile, each override with its reason, `pnpm audit`, Snyk and Dependabot in place.
- **A07 login and sessions:** cookie HttpOnly, Secure, SameSite=Strict, `/api` only; idle limit, 12 h, and logout checked on the
  server; a role change, a deactivation or a password reset ends all sessions. Unknown logins run the same password
  check. The address after login must be one of our screens (`LoginPage.tsx:54`), so no open redirect. The browser stores
  only the ID of the account, never the token.
- **CSRF:** every POST, PUT, PATCH and DELETE needs the exact header, login included.
- **Rate limits behind nginx:** nginx overwrites `X-Forwarded-For` and empties the other address headers
  (`nginx.conf:92-96`); the API believes one proxy only, and none in the development profile. The gap is SEC-P8-01.
- **A08 integrity:** no `pull_request_target`; the k6 and ZAP jobs use no GitHub secret; the branch name of `perf.yml` goes
  through an environment variable and a fixed list. The gaps are SEC-P8-03 and SEC-P8-04.
- **A09 logs:** lists of allowed fields for the security and admin logs, redaction of passwords, tokens, cookies and the
  refused row of PostgreSQL; no query string in the API or nginx. Errors give the client a general text only.
- **A10 SSRF:** the API makes no outgoing request.
- **k6 and ZAP scripts:** they attack only their own temporary stack; our limits are not raised. The scan session is masked and
  its plan file is deleted before the results are kept.
- **Secrets (0):** `.env` is not in Git. The values in the workflows, `e2e/stack/test.env` and the tests are clearly fake
  (`ci-owner-password`, `stack-test-app-password`, `test-demo-password`); `.env.example` has only `change-me` values.
- **The 27 checklist items:** 2, 3, 5 to 11, 13 to 16, 20, 22 and 23 are confirmed in the code. 1 and 12 are confirmed except
  for SEC-P8-02 and SEC-P8-01. 4 is confirmed in the nginx settings. 17, 18, 19 and 25 do not apply, as written. 21 and 24 are
  confirmed as set up in CI; their results are not. 26 is this review and the ZAP scan; 27 is not finished yet.

## Not checked

- No test, scan or request was run. The results of ZAP, k6, Snyk, `pnpm audit` and gitleaks were not seen.
- SEC-P8-01 and SEC-P8-02 come from the order of the code; a test should confirm them before the fix.
- The default rights of the GitHub token and the branch rules are settings of GitHub, not files.
- The secret search used patterns on the files at head, without the lockfile, the fixtures and the prompt log, and not on the
  Git history.
- Not read line by line: the forecasting and routing engines, most web screens, the mock handlers, most tests and
  `station.service.ts`.
