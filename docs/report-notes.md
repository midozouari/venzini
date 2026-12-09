# Report notes

Written by scribble, one short factual section per phase, as the source for the report drafters.

## Phase 2 – Database (03 Dec 2026, 342c795)

**Built:**

- P2-T1 to P2-T3: the 26 tables of SDD 5.5 (TBL-01 to TBL-26) in three Prisma migrations (network,
  platform, planning), with CHECK constraints, deferred triggers (tanker capacity, stop order), generated
  IDs (RV/PL/R/S/RK/E sequences) and the BR-30 `resource_day_locked` guard on locked days.
- P2-T4: decision log protection (SDD 5.5.4/5.5.5, ADR-08, NFR-14): `decision_log_append_only` triggers
  refusing UPDATE, DELETE and TRUNCATE for every role, REVOKE from `venzini_app`, and the
  `plan_decided_read_only` trigger on decided plans (SRS DE-15) with only the trip columns writable (FR-79).
- P2-T5 and P2-T6: a deterministic sample data generator for all 26 tables (3-year realistic history with
  documented true rules, `docs/sample-data-rules.md`), scenarios SC-01 to SC-08, and the seed
  (`pnpm seed [--scenario]`, `pnpm db:reset`, Docker seed when empty) with Argon2id hashes of `DEMO_PASSWORD`.
- P2-T7: MOD-DATA without endpoints (SDD 5.2.2, 5.3, 5.6.6): IF-WEATHER, IF-EVENTS and IF-DIST providers
  with simulated adapters, one read-only `ReferenceDataRepository`, and ALG-09 `DistanceMatrixService`
  (in-memory cache, rebuild when a station changes).
- P2-T8: CI database checks (migrate deploy, schema drift, seed and row-count check, second seed refused),
  75 BVA tests on the CHECK constraints, Istanbul coverage gates, ESLint complexity max 10.
- P2-T9: the multi-agent review team (`.claude/agents/`, guard hook, `/phase-review N`) and `docs/stqa-plan.md`.

**Decisions (final):**

- Tank level and reading time are optional together (deviation from SDD TBL-07) so ST017 can show "Data
  unavailable" (ERR-DATA-01).
- `decision_log_entry.correlation_id` is varchar(100) with the safe-ID check, not uuid (deviation from SDD
  TBL-24), so decisions made with client correlation IDs still save.
- Decision log links use ON UPDATE RESTRICT; a changed plan or user ID can never rewrite entries.
- Decided plans are read-only in the database, not only in PlanService; Phase 7's DecisionService must update
  stops before switching the plan to decided, in one transaction.
- The owner role can still disable triggers by DDL (PostgreSQL superuser limit); the rights-and-triggers test
  detects any such change in a migration.
- MVP fixtures stay byte-identical; the new realistic history feeds only the database seed and model work.
- 3 years of sales history instead of 365 days (deviation from FR-74, SDD 8.2) so a model can learn trend and
  yearly seasonality; the 28-day held-back period is unchanged; `truth.csv` is evaluation-only.
- The seed runs as `venzini_owner` in one all-or-nothing transaction, only into an empty database;
  `SEED_ON_START` must be false in any real deployment (shared demo password).
- Coverage gates: statements 80%, branches 70%, plus 80% lines on `src/**/engine/**` (SDD 8.1); MVP functions
  above complexity 10 carry one-line exceptions; the web coverage gate waits until Phase 8.
- Report Parts are not fixed in advance; the drafters are generic and receive the Part when invoked.

**Key numbers:**

- API coverage (Istanbul): statements 88.64%, branches 79.01%, engine lines 100%
  (`docs/reviews/phase-2/phase-review.md`, gate table).
- BVA tests on CHECK constraints: 75 / 75 passed (`docs/reviews/phase-2/phase-review.md`).
- Seed SC-01: 47,222 rows in 26 tables, all matching the generator (`docs/prompt_log.md` Entry 44, PR #2 CI).

**Feeds:** database design (schema, constraints, migrations, decision-log protection), sample data and
seeding (generator, scenarios, data realism for the future forecasting model), backend architecture (data
module, provider interfaces, distance matrix), testing and quality (BVA, gray-box database tests, coverage
and complexity gates, CI checks), and the review process (multi-agent review team, Phase 2 verdict: ready
to merge, 0 blockers, 2 should fix).

## Phase 3 – Auth and Admin (04 Dec 2026, bee9f9a)

**Built:**

- P3-T1: security CI pipeline (Snyk dependency and code scans, gitleaks full-history scan, knip, pnpm audit, Dependabot, lint ban on `dangerouslySetInnerHTML`) and `docs/security-checklist.md` (27 items). Draft PR #5 "Phase 3 – Auth + Admin".
- P3-T2 and P3-T3: Argon2id password hashing (salted, 10+ characters), lockout after 5 failures in 15 min for 15 min, and `POST /api/v1/auth/login` (API-01) with a server-side session. Cookie is HttpOnly, Secure, SameSite=Strict, Path=/api, with a 12 h Max-Age. Login is limited to 10/min per IP (SDD 5.6.3, 6.1.2, SEQ-01, NFR-06, NFR-21).
- P3-T4: logout and me (API-02, API-03), and idle expiry (`SESSION_IDLE_MIN`, default 30, range 1–120).
- P3-T5: default-deny role guard from the RBAC matrix (SDD 6.1.1, `@Roles`, ENDPOINT_ACCESS), CSRF header `X-Requested-With: venzini` (403 ERR-AUTH-06), Helmet with CSP, CORS off, rate limits, and the security log (OBS-L3, one JSON line per event, never passwords, tokens or session IDs) with failed-login alerts.
- P3-T6 and P3-T7: MOD-ADMIN.
  - Users API (API-04): create, list, patch. The last active admin cannot be removed (ERR-VAL-07, checked under an advisory lock). Deactivation, role change and password reset revoke all of the user's sessions.
  - Stations API (API-05): create, list, patch, no delete. Changing a station rebuilds the distance matrix (ALG-09) in the same transaction and recomputes the serving warehouse (BR-17). Every change goes to OBS-L4 with before and after values.
- P3-T8: `GET /api/v1/reference` (API-P1) for all three roles: fuel types, warehouses and regions.
- P3-T9: TC-SEC-01 role × endpoint matrix generated from the route scan, strict response-contract checks, OWASP attack tests, database-role tests, and a migration revoking `venzini_app` rights on `_prisma_migrations`. The OWASP ZAP workflow (`.zap/rules.tsv`) and SonarQube Cloud (project `midozouari_venzini`) were added to CI. The checklist reached its final Phase 3 status: 19 done, 4 Phase 8, 4 N/A.

**Decisions (final):**

- Unknown logins lock like real ones, so the lockout does not reveal which accounts exist. ERR-AUTH-02 is returned only after the right password (the user accepted both as recommended).
- Idle expiry may end a session early. This errs on the safe side and is noted in checklist item 1.
- The rate-limit store is in memory. That is fine for one API instance, and several instances would need a shared store such as Redis (checklist item 12).
- Last-admin refusal uses ERR-VAL-07, because the SDD has no wording for it (`sdd-deviations.md`).
- An admin password reset revokes all of the user's sessions. This is a security addition to the SDD (OWASP), recorded in `sdd-deviations.md`.
- Stations stay in the road graph when inactive, and distance rows are written only between active points (`sdd-deviations.md`). Safety stock must be strictly below capacity (SRS 8.1). PATCH tanks adds or updates the listed tanks and leaves the others unchanged (the MSW difference is in `backlog.md`).
- The distance cache is cleared only after the transaction commits, never inside it.
- Reference regions come from all stations, including inactive ones, so a deactivated station can still be edited or reactivated.
- ZAP runs the unauthenticated API scan on every PR. The signed-in admin scan (slowed, logout excluded) runs weekly and on demand only. Rate limits are never raised for tests.
- Sonar was report-only on the first run and is now a hard gate (a failed gate fails the API job). `apps/web` and `apps/api/prisma` are out of coverage. Sonar code smells were fixed, and 3 sequential awaits were kept on purpose with a comment.
- Test passwords are obviously fake plain words, and `.gitleaksignore` holds exact fingerprints only (rule added to CLAUDE.md).
- The tidy review was skipped on purpose. SonarQube and jscpd in CI cover cleanup and duplication, so no agent reviewed code quality this phase.
- The 5 review findings (3 Low security, 2 Low STQA) are follow-up tasks, not blockers. The verdict is ready to merge.

**Key numbers:**

- API coverage: statements 94.42% (966/1023) and branches 89.89% (498/554), with 841 tests passing in 46 files and engine lines at 100% (`docs/reviews/phase-3/phase-review.md`, gate table).
- Review result: 0 blockers, 5 findings (firewall: High 0 / Medium 0 / Low 3, secrets found 0; nitpick: 2 Low), verdict ready to merge (`docs/reviews/phase-3/phase-review.md`, `security.md`).
- First SonarQube gate on PR #5 (new code): passed, 0 bugs, 0 vulnerabilities, 11 code smells, 0.0% duplication, 97.8% coverage. The public ZAP API scan found 0 High, with 120 rules passed (`docs/prompt_log.md` Entry 59).

**Feeds:** backend architecture (auth module, guards, MOD-ADMIN, reference API, transactions and cache ordering), security design (sessions, lockout, RBAC, CSRF, headers, security log OBS-L3 and admin change log OBS-L4, OWASP checklist), testing and quality (STQA techniques, TC-SEC matrix, attack tests, coverage gates, ZAP, SonarQube, Snyk, gitleaks), CI/CD and DevOps (security pipeline, six CI checks), SDD deviations and decisions, and the review process (slim review, tidy skipped on purpose).

## Phase 4 – Resources (09 Dec 2026, e2e9168)

**Built:**

- P4-T1: MOD-RES `ResourcesModule` with `GET /api/v1/resources/{day}` (API-06) for dispatcher and manager. It returns the latest version with master data joined, open trips of earlier days, the locked flag, last update by and at, and 404 ERR-API-01. Before it, a fix in `packages/contracts` added a real-calendar check to the shared `LocalDate`: 2026-11-31 now gives 400 ERR-VAL-02 on every endpoint that takes a day, not a 500.
- P4-T2: `PUT /api/v1/resources/{day}` (API-07, SRS FR-07 to FR-09, 9.3) for the dispatcher. Pure save rules check that every ID exists and is active, that no row repeats, and that at least one value changes. The request is merged over the latest version and WARN-RES-01 is raised when it applies. One transaction writes a full new version (latest + 1) using the fixed clock.
- P4-T3: day locking (BR-30, SDD 5.10.3). A shared helper `lockDay(tx, day)` in `core/prisma` takes `pg_advisory_xact_lock` per day, and the locked check then answers 409 ERR-VAL-04 before any row check. The database trigger's refusal is also mapped to 409, so locked seeded past days answer 409 instead of 500.
- P4-T4: `PATCH` trip times and cancel (API-08, SDD SM-03, SEQ-08, SRS FR-79, FR-84). The states are planned → departed → returned, or planned → cancelled. A cancel needs a reason of up to 200 characters. The trip row is locked with `FOR UPDATE`. `time_gap_min` is set when the return is recorded, and `trip_updated_by` and `trip_updated_at` are stored.
- P4-T5: `GET /api/v1/trips` (API-P3) for dispatcher and manager; admin gets 403. It is paged with a default size of 50, and `time_gap_pct` is computed on the server when the list is read (TBL-19 stores only minutes).
- P4-T6: database-aware flow tests for UC-02 (8 tests) and UC-10 (9 tests). One shared mock/API parity table covers API-06, 07, 08 and P3, with a guard test. The phase also added Swagger examples and a Swagger check, plus updates to `sdd-deviations.md` and `backlog.md`.

**Decisions (final):**

- Rows left out of a save keep their latest values. On a day's first save, left-out tankers and drivers are unavailable and left-out stock is 0 L. The first save is always accepted, even with empty lists.
- WARN-RES-01 counts only departed trips from earlier days and never blocks the save.
- API-07 carries no base version (SDD 5.6.3), so the per-day advisory lock serialises two saves at the same moment: they get versions 4 and 5 and nothing is lost.
- Duplicate rows give ERR-VAL-02 "must appear only once". Stock has a contract maximum of 2,147,483,647 L, so a larger value gives 400, not 500.
- There is no warehouse-to-fuel-type link in the master data (TBL-04, TBL-05), so each version covers every active warehouse × every fuel type.
- A locked day gives 409 ERR-VAL-04 and no new error code was added. Prisma 7 drops the trigger's constraint name, so SQLSTATE 23514 counts as "day locked" only when `resource_day_is_locked(day)` confirms it. This is recorded as a note in `sdd-deviations.md`.
- Prisma's 5 s transaction timeout is kept. A Phase 6 backlog line says plan generation must take the day lock only while it writes its result.
- API-08 never takes the day lock. Trip times can be recorded on a locked day.
- A departure or a return in the future is refused (the return case is a deviation in `sdd-deviations.md`). There is no earliest allowed time.
- SM-03 is kept: returned and cancelled trips are read-only, and the time gap always uses the latest stored departure. Only plan status `decided` qualifies; `partly_decided` gets 409.
- The trips list shows only the routes of the day's current decided plan that have an approved stop. Before the plan is decided, the list is empty.
- Every test that uses "now" runs on a fake clock given to the service.
- `sdd-deviations.md` has three notes, none of them deviations:
  - SDD 5.4 says "four trip columns" but seven are written;
  - the ERR-VAL-04 wording for a trip that is not approved yet;
  - cancel comes from SDD SM-03 / API-08, not from UC-10.
- Mock/API parity is kept in one shared case table that both sides run. Its "future" times use 2099 because the mock's clock runs in real time. The mock now answers 409 ERR-VAL-04 for a route of an undecided plan, like the API.

**Key numbers:**

- API coverage: statements 95.41% (1185/1242) and branches 91.74% (600/654), with 1186 API tests in 58 files, all passing (`docs/reviews/phase-4/phase-review.md`, gate table).
- Mock/API parity table: 50/50 cases on both the mock and the API (`docs/prompt_log.md` Entry 79).
- Review result: 0 blockers and 8 findings (1 should fix, CQ-P4-01; 7 nice to have). Firewall: High 0 / Medium 0 / Low 0, secrets found 0. Verdict: ready to merge (`docs/reviews/phase-4/phase-review.md`).

**Feeds:** backend architecture (resources module, transactions, shared day-lock helper, row locking), database design (resource versions, BR-30 trigger mapping, advisory locks), API design and contracts (API-06, 07, 08, P3, paging, error codes, calendar-valid dates), testing and quality (state-transition, decision-table and boundary tests, forced-concurrency red-first tests, UC-02 and UC-10 flow tests, mock/API parity, coverage and duplication gates), SDD deviations and decisions, and the review process (Phase 4 verdict).
