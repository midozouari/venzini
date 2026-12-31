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

## Phase 5 – Forecast and Risk (23 Dec 2026, b5083b9)

**Built:**

- P5-T1: the shared FR-83 rules in `packages/contracts`: 7-day horizon, risk limits of 24 h and 72 h, uncertain below 70%, a 60% cap for similar stations, and at least 14 sales days in the last 28. The pure `ForecastEngine` interface (returns a Promise) and the synchronous `RiskScorer` interface, bound in code through the `FORECAST_ENGINE` and `RISK_SCORER` tokens. `latestSalesDate()` sets the default reference date. A purity test bans the clock, the environment and `Math.random` in engines.
- P5-T2 and P5-T3: ALG-01 and ALG-02 as the statistical engine `fc-stat-1.0.0` (`apps/api/src/forecast/engine/stat/`). It has one pure function per factor, with the constants pinned to the model version. Similar-stations baseline: same region first, then the whole network, scaled by capacity, else `NoUsableSalesError`. Confidence, the 80% band and ordered uncertain reasons follow Equations 8–12 (8 and 10 corrected). `StatisticalForecastEngine` is bound in `ForecastModule`.
- P5-T4: `GET /forecasts` (API-10, manager) and `GET /forecasts/totals` (API-19; manager sees both levels, dispatcher sees warehouse level only, D-17). Inputs load in bulk. Each forecast is stored once per `input_version` hash with `ON CONFLICT DO NOTHING`; the app role has SELECT and INSERT only. Template catalogue tpl-1.2.0 adds TPL-FC-10 to 30. The shared `stockout()` lives in `contracts/stockout.ts`. `manual_planning` and ERR-AI-01 are removed from the contract, the mock and the screen (SRS FR-17 to FR-23, FR-83, FR-85).
- P5-T5: ALG-03 `Alg03RiskScorer` in `RiskModule` (SRS FR-24, FR-25). It uses `stockout()`, sets the risk level from exact hours (BR-26) and computes the refill with Eq. 17. The Eq. 16 ranking puts null hours and null distance last and does not depend on input order. SC-07 and SC-08 tank levels are now pinned from `fc-stat-1.0.0`.
- P5-T6: `GET /network` (API-09, manager; SRS FR-14 to FR-16), with `NetworkController`, `RiskService` and a pure `network-view.ts`. Forecasts and risks always use the default reference date; `day` selects only that day's resources and plan status. When one tank's data is missing, the other tank's risk is still shown. Hours shown are rounded down to 0.1 h. Catalogue tpl-1.3.0 adds TPL-RISK-H1, H0 and HE.
- P5-T7: TC-AI-01 accuracy gates in `pnpm test`, run on the engine bound to `FORECAST_ENGINE` (held back 06 Oct – 02 Nov 2026, 4 weekly forecasts, 40 series). Also: TC-AI-01b robustness tests (no weather, 10% of history removed, no events), TC IDs added to the TC-AI-02, 04b and 06 tests, the Phase 5 part of TC-AI-04c, a UC-03 → UC-04 flow test across API-09, 10 and 19, the gate values in the CI run summary, and `docs/ai-evaluation.md`.

**Decisions (final):**

- ALG-01 is a statistical TypeScript engine; real machine learning comes in Phase 9 behind the same interface. There is no random noise term (SDD Equation 6 removed).
- Equations 1–7 and the 1.10 holiday value come from the author's Word source of the final SDD, because the final SDD PDF has blank equations. The rule "no seasonal effect with less than 365 days" comes from the SDD 1.0 draft only.
- The orders factor stays neutral (1, "not available", no confidence penalty) for all of Phase 5: the seed has 20 days of deliveries and Equation 5 needs 28.
- Holidays are left out of the weekday baseline, the 28-day fallback and cv. The fixed 1.10 is replaced by a holiday factor estimated from the station's last 365 days (clamped 0.80–1.25, 1.00 with fewer than 5 holidays). Ramadan has no factor and is a known limitation.
- Short-history stations are always planned automatically (final SRS FR-83). With no usable peer anywhere, the answer is 422 ERR-DATA-01, never `manual_planning`.
- Equations 8 and 10 are replaced: one pooled cv per tank, sigma = cv × litres × sqrt(1 + 1/n) with no growth per day, and cv = sqrt(a² + b²) for similar stations. This method (S1) was adopted by a decision rule fixed before the results were seen, and it passed in both test years.
- Known limitation: confidence barely separates the real error on this data, but the band is well calibrated. The SDD penalties stay for real weather forecasts and are checked again in Phase 9.
- `ref_date` must fall within the 365 days up to the latest sales date (else 400 ERR-VAL-02). The tank level factor is computed on read, only for the default reference date.
- A station is ranked only if a tank needs fuel (FR-25) and has a refill above 0 (the MVP rule). Two fuels give one station result: highest risk, shortest hours, total refill.
- RiskModule reads the plan status with a plain query, so there is no Risk → Routing cycle. A station with only some data missing keeps `data_available` true, so a known danger is never hidden.
- Each template catalogue version bump identifies the exact sentences used (tpl-1.3.0 is kept, with the updated seed hash).
- The FR-27 gap (no reason for medium or low risk in API-09) moves to Phase 6, where every plan stop gets its reason. The API-09 contract stays as it is.
- Without event rows, confidence does not drop (a day with no row means "no event"). After removing 10% of the history, confidence does not drop in 12 of 40 series. Both are recorded in the TC-AI-01b deviation row.
- The "holidays back in the baseline" fault is caught by a unit test and the SC-07 tests, not by the accuracy gates, because the held-back weeks have too few holidays.
- Accuracy on generated data proves that the pipeline works, not real-world accuracy. The recorded weather is used as if it had been forecast, which flatters the result.

**Key numbers:**

- TC-AI-01 on 1,079 held-back days: MAPE 8.86% (gate ≤ 15%), bias +2.92% (gate |bias| ≤ 5%), 80% band coverage 84.06% (gate ≥ 75%) (`docs/reviews/phase-5/phase-review.md`, gate table).
- API coverage: statements 96.44% (1,953/2,025), branches 92.46% (1,043/1,128), engine lines 99.1%; 1,557 API tests passed in 87 files, 1 todo (`docs/reviews/phase-5/phase-review.md`).
- Review result: 0 blockers and 17 findings (3 should fix: QA-P5-01, CQ-P5-01, CQ-P5-02; 14 nice to have). Firewall: High 0 / Medium 0 / Low 2, secrets found 0. Duplication 0.12%. Verdict: ready to merge (`docs/reviews/phase-5/phase-review.md`).

**Feeds:** forecasting and AI design (ALG-01 and ALG-02 statistical engine, factors, holiday estimate, similar-stations baseline, pooled cv and band, engine interface for Phase 9), risk and prioritisation (ALG-03, time to stockout, ranking, refill), backend architecture (forecast and risk modules, injection tokens, module boundaries, bulk loading), API design and contracts (API-09, API-10, API-19, D-17, `ref_date` rules, error codes, removal of `manual_planning`), explainability (TPL-FC and TPL-RISK-H templates, catalogue versions, TC-AI-04b), database design (forecast storage by input hash, app-role rights), testing and quality (backtest, TC-AI-01 gates, robustness tests, fault-injection proof, flow test, coverage), SDD deviations and decisions, and the review process (Phase 5 verdict).

## Phase 6 – Routing + Cost (25 Dec 2026, bee7777)

**Built:**

- P6-T0: the ALG-08 sentence filling moved to its own module, `apps/api/src/explanation/` (MOD-EXPL): pure functions with no database. Forecast and Risk import it, never the opposite. Test schemas no longer wait for one migration lock.
- P6-T1 and P6-T2: warehouse stock allocation (ALG-03, Equations 18 and 19) and the ALG-04 construction (Equations 20–24: cheapest insertion in priority order, second trips, time windows, compartments). An independent `PlanValidator` checks the hard rules on every plan, and later also that each "no stock" reason is true (FR-38).
- P6-T3: ALG-05 `CostCalculator` in the cost module (Equation 27, AC-16).
- P6-T4: the local search on Equation 23: 2-opt, relocate, whole-trip move, exchange move, shakes, and retries for unserved stations. TC-AI-03 (hard rules, 100 generated plans) and TC-AI-03b (distance to the optimum, 10 small instances) run in `pnpm test`; `eval:routing` and `perf:routing` give the detailed tables.
- P6-T5: API-11 (generate a plan), API-12 and API-P2 (read plans), on the real engine. One migration adds `plan.notes`, `route.segments` and `stop.wait_min`. Catalogue tpl-1.4.0 gives a reason for every stop (FR-27) and every unserved fuel (FR-38). The mock follows the same day range through a shared parity table. Tests cover races, saving, the UC-05 flow and TC-AI-04c on every stop.
- P6-T6 and P6-T7: each plan is calculated in a worker thread, with a time limit and clean errors for a crash, no answer and a shutdown. The three `ROUTING_` settings are checked at start. Tests show the same plan from the worker and from the engine called directly on SC-01 to SC-04. The coverage gate now includes routing.

**Decisions (final):**

- One warehouse per station and plan, chosen by the most urgent fuel: the closest warehouse with at least 100 L of that fuel left. Split deliveries and loading at another warehouse are out of scope (SRS §20).
- Quantities are rounded down to whole 100 L, which never breaks free storage (BR-04); a fuel below 100 L is unserved. Unloading time is rounded up to the next minute, so no arrival is promised too early.
- A wait that cannot be removed is allowed and reported per stop (FR-78), because refusing it would leave stations unserved for a few minutes. A return at exactly 22:00 is accepted.
- Every local search move is kept only if it improves Equation 23, compared key by key: projected stockouts, then priority left unserved, then cost. A shorter trip can still cause a stockout.
- The whole-trip move, exchange move and shake are added to the SDD's two moves, because 2-opt and relocate alone passed only 4 of the 10 TC-AI-03b instances.
- The exchange move is kept although two of the four conditions fixed before its run failed; this is a judgement based on more seeds. With it, 239 of 240 runs pass (24 seeds on 10 instances), against 236 without it.
- Known limits of the search: instance 3 with seed 2 costs 6.98% above the optimum (limit 5%), and TC-AI-03 serves 1,281 stations instead of 1,282 without the move. The gate checks seed 42 only.
- An unserved station gets the reason of the furthest check it passed on any tanker (capacity, compartments, window, depot close), so the dispatcher sees what to change.
- The stored plan total is the sum of the stored route costs, and the shown total is the sum of the shown route costs, so the shown numbers add up (AC-16).
- Generating again is refused (409 ERR-VAL-04) for a decided or a partly decided plan, so no approval is lost.
- The day lock is taken only to write. Inputs come from one read-only snapshot, and the calculation runs outside any transaction. If the current plan changed meanwhile, the answer is 409 ERR-API-03; if resources were saved meanwhile, the plan is kept and shows `resources_changed`.
- Stations are carried over only from the previous day's current plan, and only if it is decided, because a draft was never carried out (BR-01).
- A plan can be made for each of the 7 forecast days, and stations are ranked by the hours left at 00:00 of the delivery day. Known limit: v1 never adds a delivery to a tank level, so a later plan can refill the same stations.
- Known limit: there is no warning when a driver of the day is still on an open trip of another plan; the SRS and SDD define this warning for tankers only.
- `plan.notes` holds codes and values under a strict schema, never sentences; sentences are made when the plan is read.
- One new worker thread per plan, one plan at a time, so a crash or an endless loop never reaches the next plan. A worker that gives no answer is stopped 5 s after the time limit, which can be at most 25 s, within the 30 s of NFR-24.
- When the API stops, the plan being calculated and the waiting ones get 500 ERR-SYS-01; a plan already being saved is saved.

**Key numbers:**

- TC-AI-03: 100 generated plans, 0 violations found by the independent validator (`docs/ai-evaluation.md`, "The exchange move").
- API-11 speed (NFR-19): 95th percentile 458 ms over 20 generations of SC-01, limit 10 s, on the development computer (`docs/ai-evaluation.md`, "Speed through the API and the worker thread").
- Phase review: 0 blockers and 26 findings (4 should fix, 22 nice to have), verdict "Ready to merge"; at this commit no finding is fixed and the phase is not merged (`docs/reviews/phase-6/phase-review.md`).

**Feeds:** routing and optimisation (ALG-04 construction, local search, Equation 23, distance to the optimum, known limits), allocation and cost (ALG-03 stock allocation, ALG-05), backend architecture (routing, cost and explanation modules, worker thread, queue, shutdown), API design and contracts (API-11, API-12, API-P2, PlanView fields, error codes), database design (the three plan columns, snapshot reads, day lock), explainability (tpl-1.4.0, stop reasons, unserved reasons, TC-AI-04c), testing and quality (TC-AI-03, TC-AI-03b, independent validator, race and worker failure tests), performance (NFR-02, NFR-19, NFR-24), SDD deviations and decisions, and the review process (Phase 6 verdict).

## Phase 7 – Decisions (27 Dec 2026, 23f9e42)

**Built:**

- P7-T1: API-13 (`reorder`, `move`, `quantity`, `reset`) in the new edit module. A reorder or move recalculates only the tankers it touches; a quantity edit makes a new optimal plan with the manager's litres fixed (engine `alg04-1.1.0`, FR-58, FR-59). One migration adds `plan.inputs` and `plan.constraints`. All writes share one path: day lock, row lock, version check, status rule, approvals kept or returned to pending.
- P7-T2: ALG-06 as a pure engine: the seven risk types RISK-01 to RISK-07, comparing the edited plan with the optimal one. The plan validator is split by subject and has a second entry, `checkEdited`, for edited plans.
- P7-T3: ALG-07 and API-14: the maximum quantity and the limit that sets it (tanker, tank or warehouse). The maximum is checked again on the server at each quantity edit.
- P7-T4: ALG-08 sentences for edits, limits, history and refused quantities (catalogues tpl-1.5.0 and tpl-1.6.0).
- P7-T5: API-15 and API-16 (approve or reject one delivery or all) in the new decision module. The status, the append-only log entries, any new plan and the lock of the day (BR-30) are saved in one transaction. A rejection makes a new plan without that station (FR-82).
- P7-T6: API-17 (list with filters, search and pages) and API-18 (full entry), read-only for the three roles (FR-73). Entries follow strict snapshot schemas.
- P7-T7: tests of the API-15/API-16 decision table, every arrow of SM-01 and SM-02, races on real connections, failed log writes, the UC-06, UC-07 and UC-08 flows, mock/API parity with the 409 cases, and TC-AI-04 (precision and recall 100% for each risk type).

**Decisions (final):**

- An edited plan is compared with the inputs it was made from, not with today's prices, windows or levels. A plan without stored inputs (the seeded draft PL-2211) cannot be edited, but it can be decided.
- Edited trips follow the time rule of the optimal plan, so an edit followed by its opposite gives exactly the optimal numbers again.
- An overloading edit is accepted and shown as RISK-01 (FR-56, D-02). It blocks approvals for that tanker's trips and "Approve all"; deliveries of other tankers can still be approved.
- An edit whose second trip would return after 22:00 is refused (422 ERR-PLAN-03), because no risk type covers it and a broken rule is never hidden.
- A partly decided plan can be edited; a decided one cannot. An approval is kept only if the tanker, litres and arrival are unchanged (D-23, SM-02), because it covers only what the manager saw.
- The first edit makes a new plan and leaves the optimal one unchanged, so the comparison and the reset stay exact.
- Fixed litres are delivered exactly or the edit is refused with the station, fuel, litres and reason. They stay after other edits, a reset and a rejection; "Make a new plan" clears them.
- A quantity edit that would leave nothing to decide is refused: only a decision closes the day.
- A rejected station never comes back in a later plan of that day and is not carried over to the next day.
- A new plan after a rejection lists the approved stations it no longer serves (`no_longer_served`), so an approved delivery never disappears without the manager being told.
- Edits take the day lock before the row lock, so an edit and a new plan at the same moment cannot overwrite each other. New plans are calculated outside the transaction and checked again under the locks.
- One plan calculation per user and at most 5 waiting, else 429 ERR-API-02. This also applies to API-11.
- If the decision or its log entry cannot be written, nothing is stored and the answer is 500 ERR-SYS-04.
- Log entries hold names as well as IDs, the delivery window and the edits in force, so an entry can be understood alone after a station, driver or manager is renamed.
- The `detail` of a database error is hidden in the logs of every endpoint, because it could contain the manager's note.

The six choices of the decision history (Build 4b) are approved. The list and the entry show the manager's name at the moment of the decision, and the search finds the old and the new names. The label describes the plan, so every approval on an edited plan is "modified". An entry whose snapshot has an unknown shape is withheld, never shown half. The filters by station find the deliveries, not the entries of a whole plan. A decision saved between two page requests can repeat a line but never lose one. The year 0000 is refused, because PostgreSQL has no such year.

**Key numbers:**

- API coverage: statements 98.29% (4,783/4,866), branches 95.28% (2,343/2,459); 2,772 API tests passed in 148 files (`docs/reviews/phase-7/phase-review.md`).
- API speed, 95th percentile on the development computer: reorder or move 131 ms, and 193 ms on 100 stations (NFR-01, API budget 250 ms); rejection with its new plan 785 ms (NFR-19, limit 10 s); slowest history search on 10,000 entries 98 ms (NFR-20, limit 200 ms) (`docs/ai-evaluation.md`, "Speed of the edits, the decisions and the history").
- Phase review: 0 blockers and 22 findings (5 should fix, 17 nice to have), verdict "Ready to merge"; at this commit no finding is fixed and the phase is not merged (`docs/reviews/phase-7/phase-review.md`).

**Feeds:** human oversight and decision support (edits, risks, limits, approvals, D-23), routing and optimisation (fixed litres, new plans after a quantity edit or a rejection), backend architecture (edit and decision modules, shared write path, locks, queue limits), API design and contracts (API-13 to API-18, error codes, strict snapshots), database design (`plan.inputs`, `plan.constraints`, append-only decision log, one transaction per decision), explainability (tpl-1.5.0 and tpl-1.6.0, TPL-WHY-01), security and audit (roles, log immutability, no personal data in logs), testing and quality (decision table, state transitions, race and failure tests, TC-AI-04, flows, parity, coverage), performance (NFR-01, NFR-19, NFR-20), SDD deviations and decisions, and the review process (Phase 7 verdict).

## Phase 8 – Connect, test, deliver (29 Dec 2026, 474f7ac)

**Built:**

- P8-T1: one shared request table for all 23 endpoints, run on the mock and on the API, comparing status, error code and field. `pnpm check:same` keeps one fingerprint for each of 154 plans and 40 forecasts. The sample plan PL-2211 left the seed, so 03 Nov starts without a plan.
- P8-T2: every screen works on the real API. `pnpm dev` and `pnpm build` use it by default (`VITE_USE_MOCKS=false`); the demo is a build of its own. Template catalogue tpl-1.7.0 adds four sentences for partly served plans.
- P8-T3, P8-T8: the whole product starts in Docker with one command, behind nginx (HTTPS with TLS 1.2 or newer, HSTS, strict page policy). A Docker job in CI tests the running containers; actions and images are pinned by commit and digest.
- P8-T4: browser tests of UC-01 to UC-11 and of the acceptance criteria on the real API, in Chrome, Firefox and Edge, each test with its own database and API; also accessibility, keyboard-only and Lighthouse checks.
- P8-T5, P8-T6: k6 load, stress, spike and soak tests, browser timings TC-PERF-01 to TC-PERF-04, time and memory limits on queries and plans, a security review of the whole application, full ZAP scans, and the report on the 27 security items.
- P8-T7 and the first part of P8-T10: the quality report (coverage, complexity, duplication, defect density, ISO/IEC 25010), a coverage gate for the web app, length checks for sentences (NFR-09), usability sheets, the installation guide and the known limits.

**Decisions (final):**

- The real API uses the real date, because a false server date would also falsify the decision log, the sessions and the locks. The first delivery day shown stays 03 Nov 2026, because the sample data ends on 02 Nov.
- The switch from the mock to the API is made for the whole app at once, because the session, the plan and the decisions cross all screens. The demo stays a separate build.
- Two ports, on this computer only: 8080 plain and 8443 HTTPS with a home-made certificate. HSTS is sent on HTTPS only.
- Nothing is seeded unless `SEED_ON_START` is set, so a forgotten setting never leaves a working admin account.
- The API trusts exactly one proxy, so the limits for each address still work behind nginx.
- On each change, the real API suite runs in three browsers and the demo suite in Chrome only, because the demo is no longer the product.
- A plan that takes too long or needs too much memory answers 422 ERR-PLAN-03 with a clear sentence, not an error 500. The routing worker may use 128 MB.
- The speed tests run on GitHub with the containers held to fixed limits. 20 users stand for normal use and 100 for the extreme; no document gives a number.
- The web coverage gate is the measured value (28% of lines), without the mock. It may rise, never fall. (Raised to the 70% of SDD 8.1 after Phase 8, Entry 141.)
- The forecast clean-up, the final model numbers, the last long runs and the tag v1.0.0 wait until after Phase 9, so that v1.0.0 is tagged once.

**Key numbers:**

- Coverage: the **web app is at 28.1% of lines, against the 70% of SDD 8.1: this gate fails** (90.7% after the coverage build that followed, Entry 141). The API is at 98.52% of statements and 95.79% of branches (`docs/quality-report.md`; API from CI run 52535148029, on commit 455a1b5).
- Soak test, 20 users for 4 hours: 287,728 requests, 0 errors, 0 restarts, 95th percentile 183 ms (NFR-03). In the stress test the limit is about 30 requests a second, reached between 20 and 40 users (`docs/performance-report.md`).
- Phase review: 0 blockers, 18 findings (3 should fix, 15 nice to have), verdict "Ready to merge", for commit 474f7ac (`docs/reviews/phase-8/phase-review.md`).

**Still open at this commit:**

- Security item 26: **closed since (Entry 144).** The last of the 21 parts of the full ZAP scan, the pages as the manager, is complete (run 52583694320): findings of level "Information" only, no answer 5xx.
- TC-USE-01: the test with 5 people is not done.
- TC-USE-02: tests check the sentence lengths, but a person must still read the words. One refusal message can still pass 25 words and is not in the check (QA-P8-03).
- AC-21: the signature is missing.

**Feeds:** system integration (from the mock to the real API), deployment and DevOps (Docker, nginx, CI), testing and quality (browser tests, coverage and its gap, defect density, ISO/IEC 25010), performance (load, stress, spike, soak, limits), security (27 items, ZAP, whole-application review), usability and acceptance (TC-USE-01, TC-USE-02, AC-21), SDD deviations and known limits, and the review process.

## Release – After Phase 8: trained model, Ponytail pass, business simulation, last review (31 Dec 2026, 371c8e5)

**Built:**

- P9-T2 to P9-T4, the trained model `fc-ml-1.0.0`: three LightGBM models (low, middle, high) with 22 inputs, trained in Python in `ml/` on public road fuel sales of 176 UK areas (DESNZ), 24 Feb 2020 to 31 Dec 2025. The shops of Ecuador (Favorita) were used only to test another place, and no row of them is in Git.
- P9-T4, the final test on 1 Jan to 27 Sep 2026, days the model had never seen, opened once: MAPE 4.79%, against 7.45% for Venzini's formula and 7.94% for "same weekday last week". The range holds 78.9% of the real sales. On regions never seen in the training the MAPE is 4.88%. On the shops of Ecuador it is 17.0%, no better than "same weekday last week" (16.7%).
- P9-T5, the engine that chooses, `fc-auto-1.0.0`: for each station and fuel it uses the formula `fc-stat-1.0.0` or the model (ALG-01, ALG-02). The API reads the trees with its own TypeScript, with no Python in the product; the 200 reference cases give the same numbers (difference under 0.000000001). Eight explanation texts were added (ALG-08).
  - On the UK sales of 2026: MAPE 4.89% for the chooser, 7.47% for the formula, 4.77% for the model alone; range coverage 83.1%.
  - On the sample data it changes almost nothing: 8.46% over one year for both the chooser and the formula. On 02 Nov 2026, 1 tank of 40 uses the model (ST014 Petrol 95). On the 340 days where the model was chosen, the range widened for each tank holds 79.4% of the sales, against 59.4% for the saved range.
  - The gates of TC-AI-01 pass with the chooser: MAPE 8.82%, bias +2.76%, coverage 83.7%. They still catch a broken engine: with litres +10%, 2 of the 3 gates fail (bias +10.0%, coverage 66.0%), while MAPE (13.6%) passes.
- P8-T9, the Ponytail pass, which simplifies the code without changing what it does (`docs/ponytail-report.md`):
  - functions above complexity 10: from 34 (highest 43) to 0 (highest 10); duplication: from 0.96% to 0.72%; import cycles: from 1 to 0 in the graph, and CI now checks the imports;
  - lines did not go down: 95,214 before, 95,771 after, because the large web components became small named parts;
  - same behaviour: 154 plans and 40 forecasts identical, 80 screen states identical in picture and HTML, 4,850 random requests answered the same by the old and the new mock, no measurable difference in speed.
- TC-AI-05, the 28-day simulation (SRS 3 and 16.3, 06 Oct to 02 Nov 2026) of Venzini and two simple baselines, from two starting levels (`pnpm --filter @venzini/api eval:business`). Against baseline A, the rule of the SRS:
  - **BG-01, stockouts: no difference.** No tank ever reaches 0, with any of the three. This gives no proof that Venzini reduces stockouts.
  - **BG-02, stock above the target: Venzini wins.** 19,036 L on average against 140,226 L (start 1), and 183 L against 155,540 L (start 2). The target (safety stock + 7 average days) is close to Venzini's own refill level (safety stock + 7 forecast days), which helps Venzini here.
  - **BG-03, km and route fuel cost: Venzini loses clearly.** 7.064 km per 1,000 L delivered against 0.541 (start 1), and 5.322 against 0.655 (start 2). The route fuel cost per 1,000 L is $4.26 against $0.38, and $3.21 against $0.44.
  - The reason is the quantity rule (FR-25, Equation 17), not the routes: Venzini makes 19 to 20 small deliveries a day, half of them under about 1,200 L, while baseline A brings about 26,400 L per stop.
  - Limits: generated sales, one network, two starts, every plan approved as it is, and the real weather of each day instead of a weather forecast.
- P8-T10, first steps: seven sentences in plainer words (catalogue tpl-1.9.0, TC-USE-02), AC-21 signed, and the review described below.

**Decisions (final):**

- The model is used only where its MAPE on the last 56 days is at most 0.9 x that of the formula, so that a tiny difference never changes the engine. This needs 84 days in a row with sales; otherwise the formula stays.
- `FORECAST_ENGINE=formula` is the way back. The formula itself did not change by one number.
- Stock, deliveries, rain and wind are not inputs of the model: Venzini's database has no rain, wind or past stock, and the UK stock figures are averages of many stations, not one real tank.
- The model's range is widened for each tank from its own recent errors and is never narrower than the saved one, because one widening for all was too narrow for the difficult tanks.
- The forecast is multiplied by the event factor of the formula, because the model knows no local events. Neither engine knows Ramadan.
- The daily purge keeps the forecasts of plans made by the engine that chooses (migration `20261230090000`); without this change it would have deleted forecasts still in use.
- TC-AI-05 has no pass mark. Its method was committed before the first run, and nothing was changed afterwards. Larger, less frequent deliveries would lower BG-03, but neither the SRS nor the SDD has such a rule, so none was added.
- The test with 5 people (TC-USE-01) is canceled and stays a known limit.

**Key numbers:**

- Final test 2026: MAPE **4.79%** for the trained model, 7.45% for the formula (`ml/models/MODEL-CARD.md`).
- TC-AI-05, start 1, Venzini against baseline A: **86% fewer litres above the target, but about 11 times the km** (`docs/ai-evaluation.md`).
- Tests: 2,402 unit tests (contracts 240, sample data 119, web 623, API 1,420) and 1,729 API tests on the database; API coverage 98.43% of statements and 96.26% of branches (CI run 52979214470, on 371c8e5; `docs/reviews/release/phase-review.md`).

**The review of this work:** three agents reviewed everything between 251fd0c and 371c8e5, for security, tests and code quality (`docs/reviews/release/security.md`, `stqa.md`, `code-quality.md`). The verdict of captain-drop is "Ready to merge": 0 blockers, 24 findings (6 should fix, 18 nice to have). The six "should fix" are all about documents that are incomplete, old or not proven. One of them is the open High alert on LightGBM (CVE-2026-92786), which has no fixed version and concerns only `ml/`, not the product.

**Still open at this commit:** the 24 findings are not fixed yet, and the tag v1.0.0 is not set.

**Since (version 1.0.0):** 20 findings fixed, 4 in the backlog. The final numbers are 2,429 unit tests (API 1,447), 1,729 API tests and 49 defects, 1.5 for 1,000 lines ([quality report](quality-report.md)). For the report, use these.

**Feeds:** artificial intelligence (data, training, final test, choice between two engines, limits), evaluation of the business effect (BG-01 to BG-03, also where Venzini loses), code quality and refactoring (before and after), testing and quality, security of dependencies, usability and acceptance (TC-USE-02, AC-21), SDD deviations and known limits, and the review process.
