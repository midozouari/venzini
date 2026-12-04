# STQA review – Phase 3

| Agent   | Phase | Date        | Commit reviewed |
| ------- | ----- | ----------- | --------------- |
| nitpick | 3     | 04 Dec 2026 | bee9f9a         |

| Metric        | Value  |
| ------------- | ------ |
| Statements %  | 94.42  |
| Branches %    | 89.89  |
| Defects found | 0      |

Scope: `4ae39e9...bee9f9a` (auth, sessions, lockout, CSRF, rate limits, RBAC guards, stations and users admin, reference API, security suite, ZAP and Sonar set-up). Judged against `docs/stqa-plan.md`, Phase 3 line: security scanning, access-control, injection and XSS tests, plus the gates already in force.

## Gates

| Gate                              | Threshold | Measured                                              | Result |
| --------------------------------- | --------- | ----------------------------------------------------- | ------ |
| Statements (apps/api)             | >= 80%    | 94.42% (966/1023)                                     | Pass   |
| Branches (apps/api)               | >= 70%    | 89.89% (498/554)                                      | Pass   |
| Engine lines (`src/**/engine/**`) | >= 80%    | 100% (src/data/engine, incl. new serving-warehouse)   | Pass   |
| Cyclomatic complexity             | <= 10     | `pnpm lint` clean (no complexity error)               | Pass   |
| Duplication                       | < 3%      | Measured by tidy (`pnpm dup`); not repeated here      | See tidy |
| Vulnerabilities 0 critical/high   | 0         | Snyk, ZAP and Sonar are wired in CI (P3-T9); results are firewall's and CI's, not run here | Planned in CI |

Run: `pnpm test:cov`, 46 files, 841 tests, all passed. Contracts: 94.51% / 83.78%. Sample-data: 96.77% / 83.58%. The local PostgreSQL was reachable.

## Techniques used

| Technique                 | Used? | Example test |
| ------------------------- | ----- | ------------ |
| Equivalence partitioning  | Yes   | `users.e2e-spec.ts` "Equivalence partitioning: lists, duplicates, roles and IDs" (login in another case gives 400 ERR-VAL-03) |
| Boundary value analysis   | Yes   | `security-guards.e2e-spec.ts` rate limits: the 120th request passes, the 121st gets 429; login 10 per minute, the 11th gets 429. `users.e2e-spec.ts` password of 200 chars gives 200, 201 gives 400 |
| Decision tables           | Yes   | `auth-login.e2e-spec.ts` "Decision table: login outcomes" (R1..R11); `stations.e2e-spec.ts` role x operation; `reference.e2e-spec.ts` role x GET /reference |
| State transitions         | Yes   | `auth-session.e2e-spec.ts` TC-SEC-04 life of a session (active, used, 12 h expiry); `users.e2e-spec.ts` SM-04 active, inactive, active with session revocation; `auth.service.spec.ts` failure count reset after a success |
| Use-case tests            | Partly | Login, session and admin flows are exercised through the API (`auth-login`, `users`, `stations`). No Playwright use-case test for the real backend yet; the e2e suite still runs on MSW. Not required before the front-end is wired (planned) |
| Statement / branch coverage | Yes | 94.42% / 89.89% overall; admin, auth and core/security all above 95% statements |
| Gray box (DB-aware API)   | Yes   | `auth-credentials.e2e-spec.ts` TC-SEC-02/03 (no plain-text password in any column, `locked_until` stored on the 5th failure); `stations.e2e-spec.ts` rollback leaves distances and cache unchanged; `database-roles.e2e-spec.ts` |
| Security tests (P3 scope) | Yes   | `security-matrix.e2e-spec.ts` TC-SEC-01 role x endpoint, every cell (44 cases, built from a route scan, so a new route without a case fails); `security-attacks.e2e-spec.ts` SQL injection in path, query and every string body field (TC-SEC-08), stored XSS payloads, forged X-Forwarded-For / X-Real-IP / Forwarded do not reset the login limit; `security-log.e2e-spec.ts` TC-SEC-06 OBS-L3 events |

Expected in Phase 3 and missing: none. Decision tables for engines and MAPE belong to P4-P6.

## Findings

### QA-P3-01 – Config loader and `main.ts` bootstrap have no test

- **Severity:** Low
- **Where:** `apps/api/src/core/config/config.ts:19-21` and `:42-46`; `apps/api/src/main.ts:14-73`
- **Evidence:** The coverage report shows `config.ts` at 57.14% statements / 50% branches (lines 19-21 `loadDotEnv`, 42-46 `getConfig` cache) and `main.ts` at 0%. `parseConfig` itself is well covered by `config.spec.ts` (28 tests, including the new Phase 3 variables). Neither file is in this phase's diff, so this is carried over, but `getConfig` is what loads the Phase 3 secrets (session key, cookie settings) at start-up.
- **Why it matters:** The start-up path that refuses to boot on a bad or missing secret is only tested through `parseConfig`. The production-mode branch (`NODE_ENV=production` skips `.env`) is untested. `production-app.e2e-spec.ts` covers the production wiring of `app.setup.ts`, which reduces the risk. The overall gates are not affected.
- **Suggested fix:** Add a unit test for `getConfig` (cached value returned twice; production skips `.env`) and a small boot test of `main.ts`, or exclude `main.ts` from coverage on purpose with a comment.

### QA-P3-02 – A few new branches are never taken

- **Severity:** Low
- **Where:** `apps/api/src/auth/session.repository.ts:81` (default `tx = this.prisma` for `revokeAllForUser`, 66.66% branches); `apps/api/src/auth/session.guard.ts:35-45` (83.33%); `apps/api/src/core/security/csrf.guard.ts:32,38` (75%: `req.method ?? 'GET'` and `req.ip ?? null` fallbacks); `apps/api/src/admin/station.repository.ts:28-35,131`
- **Evidence:** Istanbul lists these lines as uncovered branches. They are defensive fallbacks (missing method, missing IP) and the no-transaction default. Every real code path of the guards (missing, idle, max lifetime, revoked, tampered) is covered by `auth-session.e2e-spec.ts` and `security-guards.e2e-spec.ts`.
- **Why it matters:** Branch coverage is well above the 70% gate, so no gate is at risk. Only the fallbacks for an absent IP (used in the audit log fields of CSRF and session refusals) are unproven.
- **Suggested fix:** One unit case each in `csrf.guard.spec.ts` and a `session.guard` spec with a request that has no `ip`; one repository call without a transaction.

## Checked and found fine

- Coverage gates: statements 94.42% (>= 80), branches 89.89% (>= 70), engine lines 100% (>= 80). All 841 tests pass.
- Complexity: `pnpm lint` finishes with no error, so no function above V(G) 10.
- Access control (TC-SEC-01): the role x endpoint matrix is generated from a route scan (`test/support/route-scan.ts`, `route-cases.ts`), so a new endpoint with no case fails the suite. 44 cells, plus the dedicated 403 ERR-AUTH-04 / 401 ERR-AUTH-05 checks in `security-guards.e2e-spec.ts`.
- Injection and XSS: SQL injection payloads on path, query and every string body field of the user and station write endpoints, with the assertion "4xx, or stored exactly as sent"; XSS payloads come back as plain JSON strings. Matches the Phase 3 line of the plan.
- Test quality: names match what they check in the samples read (for example the rate-limit tests assert the 120th and 121st request, the lockout test asserts the stored `locked_until` in the database). No test found that does not test what its name says.
- Gray-box depth: stored password hashes (Argon2id), session revocation on deactivation, role change and password reset, rollback of a failed station change, concurrent creates and the "two admins deactivate each other" race are checked against real PostgreSQL rows.
- Security logging: TC-SEC-06 checks each OBS-L3 event and the three fatal login alerts (3 lockouts in an hour, 5 different logins, 20 failures from one IP).
- Test isolation: the unit project needs no database; the API project uses the `venzini_test` database and a resettable throttler storage so rate-limit tests do not leak.
- Planned, not defects: full ZAP scan (Phase 8), k6 load tests (Phase 8), Lighthouse CI (Phase 8), MAPE and engine decision tables (P4-P6). The Phase 3 ZAP baseline, Snyk and SonarQube jobs are configured in `.github/workflows/zap.yml`, `ci.yml` and `sonar-project.properties`; their results are CI output.
- Duplication: measured by tidy, not repeated.
