# Venzini – Product backlog

The product backlog of Venzini, built from the user stories (Requirements Elicitation, §9) and the functional requirements of the SRS (§6). It shows what the MVP delivers and what version 1 adds.

**Status**

- **Done in MVP:** the screen and the flow can be clicked through in the MVP, on fake sample data answered by the in-browser mock API (SDD ch. 7). The mock does not calculate: it returns prepared or scripted results (SDD 7.1).
- **v1:** version 1 adds the real backend (NestJS, PostgreSQL) and the real calculations (forecasting, risk, routing, cost) described in the SDD.
- **Not planned:** out of scope (SRS §20).

**Priority** comes from the linked requirements in the SRS: *Must* if any linked FR is a Must, otherwise *Should*.

## 1. User stories

| ID | User story | Priority | FR | UC | Screen | Status | What v1 adds |
| --- | --- | --- | --- | --- | --- | --- | --- |
| US-01 | As an operations manager, I want to see all stations on a map with stockout alerts, so that I know at a glance where action is needed. | Must | FR-14, FR-15 | UC-03 | UI-02 | Done in MVP | Stock levels and risk computed from live data. |
| US-02 | As an operations manager, I want to see a 7-day demand forecast for a station and fuel type, so that I can plan deliveries ahead. | Must | FR-17, FR-18 | UC-04 | UI-03 | Done in MVP | The forecasting model (ALG-01); the MVP shows generated forecasts. |
| US-03 | As an operations manager, I want to see how confident each forecast is and what influenced it, so that I know how much to trust it. | Must | FR-21, FR-22 | UC-04 | UI-03 | Done in MVP | Confidence and factors computed by the model (ALG-02). |
| US-04 | As an operations manager, I want to see which stations are most urgent and why, so that I serve the right stations first. | Must | FR-24, FR-27 | UC-05 | UI-02, UI-05 | Done in MVP | Risk and priority computed (ALG-03). |
| US-05 | As a dispatcher, I want to upload the operational resources available for the day (tankers, drivers, warehouse stock), so that the plan is based on real resources. | Must | FR-04, FR-07, FR-08, FR-09 | UC-02 | UI-04 | Done in MVP | Saved in the database instead of the browser. |
| US-06 | As an operations manager, I want to get recommended quantities and one route per available tanker, so that I don't have to build the plan by hand. | Must | FR-28, FR-35 | UC-05 | UI-05 | Done in MVP | The routing optimizer (ALG-04); the MVP returns a prepared optimal plan. |
| US-07 | As an operations manager, I want to see the fuel cost of each route, so that I can keep delivery costs low. | Must | FR-40 | — | UI-05 | Done in MVP | Route cost computed (ALG-05). |
| US-08 | As an operations manager, I want to see only station names and IDs on the map and open details on demand, so that the map stays readable. | Must | FR-45, FR-49 | — | UI-02, UI-05 | Done in MVP | Nothing: done as specified. |
| US-09 | As an operations manager, I want to drag and drop stops to reorder them or move them to another tanker, so that I can adapt the plan to what I know on the ground. | Must | FR-55, FR-56 | UC-06 | UI-05 | Done in MVP | Any edit recalculated; the MVP scripts 5 edits and gives a generic answer to others. |
| US-10 | As an operations manager, I want to see time, distance, arrival times and cost update live as I edit, so that I see the impact of my change immediately. | Must | FR-57 | UC-06 | UI-05 | Done in MVP | Live recalculation by the engine (NFR-01). |
| US-11 | As an operations manager, I want to see the risks of my edit, how serious they are and why, so that I can decide knowingly. | Must | FR-61, FR-64 | UC-06 | UI-05 | Done in MVP | Risk analysis of any edit (ALG-06); scripted in the MVP. |
| US-12 | As an operations manager, I want to reset my edits to the optimal plan, so that I can start over quickly. | Must | FR-60 ¹ | UC-06 | UI-05 | Done in MVP | Nothing: done as specified. |
| US-13 | As an operations manager, I want to approve or reject each recommendation, so that nothing happens without my decision. | Must | FR-03, FR-68, FR-69 | UC-07 | UI-06 | Done in MVP | Re-planning after a rejection (FR-82); one scripted case in the MVP. |
| US-14 | As a distributor manager, I want to see a history of all decisions, so that I can trace who decided what and when. | Must | FR-72, FR-73 | UC-07, UC-08 | UI-07 | Done in MVP | An append-only log in the database (NFR-14). |
| US-15 | As a system admin, I want to manage user accounts and roles, so that only the right people can do each action. | Must | FR-02, FR-05 | UC-01, UC-09 | UI-01, UI-08 | Done in MVP | Real accounts with hashed passwords and server sessions. |
| US-16 | As a system admin, I want to manage station records, so that the network data stays current. | Should | FR-06 | UC-11 | UI-08 | Done in MVP | The serving warehouse recomputed from road distances (BR-17). |
| US-17 | As a dispatcher, I want to see the total forecast demand per warehouse and fuel type, so that the warehouse can prepare stock without adding up station forecasts. | Must | FR-85 ¹ | UC-04 | UI-04 | Done in MVP | Totals computed from the live forecasts. |
| US-18 | As an operations manager, I want to see the maximum quantity allowed while I edit a delivery, so that I never overload a tanker or a tank. | Should | FR-75, FR-76 ¹ | UC-06 | UI-05 | Done in MVP | The limit computed for any stop (ALG-07); the logic of these Should items comes after the MVP (D-24). |
| US-19 | As a dispatcher, I want to record when each tanker leaves and returns, so that planned and actual trip times can be compared. | Must | FR-78, FR-79, FR-84 ¹ | UC-10 | UI-04 | Done in MVP | Saved in the database. |
| US-20 | As an operations manager, I want to approve or reject the whole plan in one step, so that I save time when the plan is fine. | Must | FR-80 ¹ | UC-07 | UI-06 | Done in MVP | Nothing: done as specified. |
| US-21 | As an operations manager, I want to manage station records, so that the network data stays current. | Should | FR-06 ¹ | UC-11 | UI-08 | Done in MVP | As US-16 (D-15). |

¹ The SRS links US-01 to US-16 to their requirements. US-12 and US-17 to US-21 have no use-case link in the SRS (US-12 only through FR-60), so their requirements and use cases are linked here by subject.

US-14 says "distributor manager" in the elicitation document; in Venzini this is the operations manager, and all three roles can read the history (D-10).

## 2. Functional requirements

Every FR of the SRS, with its priority and where it stands. **Engine** means the requirement is about how the real calculation works: the MVP shows prepared results that respect it, and v1 computes them.

| FR | Requirement | Priority | User stories | Status |
| --- | --- | --- | --- | --- |
| FR-01 | Login required | Must | — | Done in MVP |
| FR-02 | Three roles with defined permissions | Must | US-15 | Done in MVP |
| FR-03 | Only managers approve or reject | Must | US-13 | Done in MVP |
| FR-04 | Only dispatchers change resources | Must | US-05 | Done in MVP |
| FR-05 | Manage user accounts | Must | US-15 | Done in MVP |
| FR-06 | Manage station records | Should | US-16, US-21 | Done in MVP |
| FR-07 | Upload available tankers | Must | US-05 | Done in MVP |
| FR-08 | Upload available drivers | Must | US-05 | Done in MVP |
| FR-09 | Upload warehouse fuel stock | Must | US-05 | Done in MVP |
| FR-10 | Upload other resource data | Should | — | Not planned (SRS §20) |
| FR-11 | Update resources until the plan is decided | Must | — | Done in MVP |
| FR-12 | Plan uses the latest resources | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-13 | Show last resource update | Must | — | Done in MVP |
| FR-14 | Map of all active stations | Must | US-01 | Done in MVP |
| FR-15 | Stockout-risk alerts | Must | US-01 | Done in MVP |
| FR-16 | Current tank levels | Must | — | Done in MVP |
| FR-17 | Select station and fuel type | Must | US-02 | Done in MVP |
| FR-18 | 7-day daily forecast | Must | US-02 | Done in MVP |
| FR-19 | Forecast inputs | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-20 | Forecast chart | Must | — | Done in MVP |
| FR-21 | Confidence level | Must | US-03 | Done in MVP |
| FR-22 | Contributing factors | Must | US-03 | Done in MVP |
| FR-23 | Uncertain forecast flag | Must | — | Done in MVP |
| FR-24 | Station risk level | Must | US-04 | Done in MVP |
| FR-25 | Delivery priority | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-26 | Yield-management allocation | Should | — | v1 |
| FR-27 | Reasons for urgency | Must | US-04 | Done in MVP |
| FR-28 | Recommended litres per station and fuel type | Must | US-06 | Done in MVP |
| FR-29 | Never above free storage | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-30 | Keep stations above safety stock | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-31 | Never above tanker capacity | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-32 | Within delivery windows | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-33 | Within warehouse stock | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-34 | Closest warehouse | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-35 | One route per tanker, each with a driver | Must | US-06 | Done in MVP |
| FR-36 | Routes start and end at the home warehouse | Must | — | Done in MVP |
| FR-37 | Always produce a plan | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-38 | Highest priority first; list unserved | Must | — | Done in MVP |
| FR-39 | Stop when a critical resource is missing | Must | — | Done in MVP |
| FR-40 | Route fuel cost | Must | US-07 | Done in MVP |
| FR-41 | Cost in route optimization | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-42 | Show route and total cost | Must | — | Done in MVP |
| FR-43 | Optimal vs. edited cost | Must | — | Done in MVP |
| FR-44 | Saving and risks shown together | Must | — | Done in MVP |
| FR-45 | Directed route paths | Must | US-08 | Done in MVP |
| FR-46 | Stop numbers | Must | — | Done in MVP |
| FR-47 | Urgency colors | Must | — | Done in MVP |
| FR-48 | Urgency not by color alone | Must | — | Done in MVP |
| FR-49 | Clean map by default | Must | US-08 | Done in MVP |
| FR-50 | Station details box | Must | — | Done in MVP |
| FR-51 | Segment labels | Must | — | Done in MVP |
| FR-52 | Route and plan totals | Must | — | Done in MVP |
| FR-53 | One line color per tanker | Must | — | Done in MVP |
| FR-54 | Tanker filter | Must | — | Done in MVP |
| FR-55 | Reorder stops by drag and drop | Must | US-09 | Done in MVP |
| FR-56 | Move a station to another tanker | Must | US-09 | Done in MVP |
| FR-57 | Live recalculation | Must | US-10 | Done in MVP |
| FR-58 | Edit delivery quantities | Should | — | Done in MVP |
| FR-59 | New optimal plan after quantity edit | Should | — | Done in MVP |
| FR-60 | Reset to optimal | Must | US-12 | Done in MVP |
| FR-61 | Compare edited vs. optimal | Must | US-11 | Done in MVP |
| FR-62 | Detect risks | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-63 | Severity per risk | Must | — | Engine: v1 (MVP shows prepared results) |
| FR-64 | Reason per risk | Must | US-11 | Done in MVP |
| FR-65 | Highlight affected elements | Must | — | Done in MVP |
| FR-66 | "No risk" message | Must | — | Done in MVP |
| FR-67 | Approval allowed with warnings | Must | — | Done in MVP |
| FR-68 | List recommended actions | Must | US-13 | Done in MVP |
| FR-69 | Approve or reject each action | Must | US-13 | Done in MVP |
| FR-70 | Approve or reject an edited plan | Must | — | Done in MVP |
| FR-71 | Nothing final without approval | Must | — | Done in MVP |
| FR-72 | Record every decision | Must | US-14 | Done in MVP |
| FR-73 | View decision history | Must | US-14 | Done in MVP |
| FR-74 | Run on sample data | Must | — | Done in MVP |
| FR-75 | Show the quantity limit while editing | Should | US-18 | Done in MVP |
| FR-76 | Block save above the limit | Should | US-18 | Done in MVP |
| FR-77 | Block approval on capacity exceeded | Must | — | Done in MVP |
| FR-78 | Estimated trip times | Must | US-19 | Done in MVP |
| FR-79 | Record actual trip times | Must | US-19 | Done in MVP |
| FR-80 | Approve or reject the whole plan | Must | US-20 | Done in MVP |
| FR-81 | Adjust opens the planner | Must | — | Done in MVP |
| FR-82 | Effect of a rejected action | Must | — | Done in MVP |
| FR-83 | Manual planning flag | Must | — | Done in MVP |
| FR-84 | Estimated vs. actual trip time | Should | US-19 | Done in MVP |
| FR-85 | Network and warehouse forecast totals | Must | US-17 | Done in MVP |

**Closed in P8-T1 (P3-T6).** The browser mock of API-04 (`apps/web/src/mocks/handlers/admin.ts`) does not yet refuse to deactivate or demote the last active admin (SRS 12), and does not end sessions on a password reset; the real API does both. Align the mock when the web app is connected to the API. **Done:** the mock follows the API (parity table of Phase 8).

**Closed in P8-T1 (P3-T7).** The browser mock of API-05 (`apps/web/src/mocks/handlers/admin.ts`) differs from the real API in three ways: a `PATCH` with `tanks` replaces the whole tank list, whereas the API adds or updates the listed tanks and leaves the others unchanged (tanks are referenced by sales history and forecasts and are never deleted); a new station gets no serving warehouse, whereas the API rebuilds the distances and sets it (BR-17); and moving or (de)activating a station changes no distances. Align the mock when the web app is connected to the API. **Done:** the mock follows the API; it takes the closest warehouse in a straight line, the API by road (`docs/sdd-deviations.md`).

**Done in P3-T9 (from P3-T8).** `@ZodResponse` only documents a response in Swagger; it does not check it. Today each endpoint stays safe because its service or controller calls the contract's `.parse()` (which drops unknown keys), but nothing enforces that for every endpoint. Add a check that every endpoint's actual response parses against its **strict** contract schema (no extra key at any level), so no field beyond the contract (a hash, a status, a timestamp) can leak, for example a response-validation interceptor or a test that calls every route of the route scan and parses the body strictly. **Done:** `@ZodResponse` now also stores its schema, and the TC-SEC-01 matrix (`security-matrix.e2e-spec.ts`) parses every success body of every route against it, made strict at every level (`test/support/deep-strict.ts`); a route with a success body but no `@ZodResponse` fails too.

**Closed in P8-T1 (P3-T9).** PostgreSQL lets every role create temporary tables by default (`TEMPORARY` on the database for `PUBLIC`), so `venzini_app` can too. The API never uses them, so it is harmless, but least privilege says remove it: add `REVOKE TEMPORARY ON DATABASE ... FROM PUBLIC` to `docker/db/init/01-roles.sh` and `02-test-db.sh`, and add the check to `database-roles.e2e-spec.ts` (`has_database_privilege(current_database(), 'TEMP')` false). Existing local data volumes keep the old right until they are recreated (`pnpm db:down` and `pnpm db:up` with a new volume). **Done:** in both init scripts and in the migration `20261228090000_no_temporary_tables`, so an existing database loses the right with its next migration, without a new volume; tested in `database-roles.e2e-spec.ts`.

**Closed in P8-T3 (P3 review, SEC-P3-02): off unless `SEED_ON_START=true`.** The demo seed is on by default (`SEED_ON_START` defaults to `true` in `docker-compose.yml` and `apps/api/docker-migrate.sh`). Since Phase 3 the seeded accounts can really log in, including the admin `nadia.a`, all with the shared `DEMO_PASSWORD`. A deployment that forgets `SEED_ON_START=false` has a working admin account (OWASP A05). Default to `false` in compose and the script, and set `true` only in the development `.env.example`, or print a loud warning when the seed runs with `NODE_ENV=production`. Check SDD 5.11.2 first, because it names this option.

**Closed in P8-T3 (P3 review, SEC-P3-03): actions pinned by commit, images by digest, both followed by Dependabot.** CI actions and Docker images are pinned by exact tag, not by commit SHA or digest (`.github/workflows/ci.yml`, `zap.yml`: SonarQube scan, pnpm, upload-artifact, cache, gitleaks, ZAP). A tag can be moved, and the new code would run with `SONAR_TOKEN` and `SNYK_TOKEN` (OWASP A08). Pin third-party actions to commit SHAs and the images to digests, with the version in a comment, and let Dependabot keep them current.

**Closed in P8-T3 (P3 review, QA-P3-01): unit tests of `getConfig`; the Docker job of CI starts the real `main.ts`.** The API start-up path has no test: `getConfig` and `loadDotEnv` in `apps/api/src/core/config/config.ts` (57% statements; the cached value and "production skips `.env`" branches) and `apps/api/src/main.ts` (0%). Add a unit test for `getConfig` and a small boot test of `main.ts`, or exclude `main.ts` from coverage on purpose with a comment.

**Closed in P8-T7 (P3 review, QA-P3-02): one unit test each** (`csrf.guard.spec.ts`, `session.guard.spec.ts`, `session.repository.spec.ts`). A few defensive branches are never taken by the tests: the absent-method and absent-IP fallbacks in `apps/api/src/core/security/csrf.guard.ts` and `apps/api/src/auth/session.guard.ts`, and the no-transaction default of `revokeAllForUser` in `apps/api/src/auth/session.repository.ts`. Add one unit case each (a request with no `ip`, a repository call without a transaction).

**Open for Phase 8 (P5-T1).** Two circular imports in the API, found by a one-off `madge --circular` run (no cycle check runs in CI yet): `apps/api/src/auth/auth.service.ts` ↔ `apps/api/src/auth/session.service.ts`, and `apps/api/src/resources/resource.repository.ts` ↔ `apps/api/src/resources/resource-save.rules.ts`. Break them (for example, move the shared type or function into its own file), and add the cycle check to CI with the module-boundary rules below.

**Open for Phase 8 (P4-T1).** Module-boundary lint rules (SDD) not set up: no eslint-plugin-boundaries/madge. Add them, Phase 8.

**Watch (P4-T2).** auth-session.e2e-spec.ts failed once as a whole file in a full test:api run (Dec 2026), not reproduced in 5 runs; watch for it.

**Closed in P5-T4 (P5-T1).** API-10 and API-19 read only `forecast` rows of the bound engine's model version (`fc-stat-1.0.0`), so the seeded `fc-sim-1.1.0` rows are never returned (`test/api/forecasts.e2e-spec.ts`). API-09 reads forecasts in P5-T5 and must keep the same rule.

**Closed in P5-T4 (P5-T2).** `manual_planning` and ERR-AI-01 are removed (not in the final SRS): the `Forecast` contract's `status` is always `ok`; no usable sales is 422 ERR-DATA-01 "Data unavailable for {station}.", which the forecast screen shows instead.

**Open for P8-T6 (P5-T4).** The ZAP scan runs without a session on pull requests (every forecast request is 401) and as the admin on schedule (403). Add a scan signed in as the manager (`sara.m`), so API-10 and API-19 are scanned past the login. It writes forecast rows into the CI database.

**Closed (Entry 143, SEC-P5-01): the purge runs in CoreModule every day through the function `purge_old_rows()` (migration `20261229090000_daily_purge`).** The daily purge of forecasts that no plan uses is not built. The runtime role `venzini_app` can no longer delete `forecast` rows (migration `20261223090000_forecast_api`), so the purge needs its own way to delete: a job running as the owner role, or a narrow `SECURITY DEFINER` function, decided when the purge is built. Phase 5 review (SEC-P5-01, Low): until the purge exists, the table only grows. API-09, API-10 and API-19 are GET requests, yet each stores a new forecast row when no stored row matches its inputs (`apps/api/src/forecast/forecast.service.ts`, `ForecastService.make`), for example for each new `ref_date`. The growth is bounded (`ref_date` at most 364 days back, few tanks, manager only for station forecasts, 120 requests a minute per user), but the purge must cover these rows too.

**Closed in P9-T5: TC-AI-01 and TC-AI-01b judge the bound engine with the production `buildInput`, deliveries included; the parity test now compares the whole input.** **Open for Phase 9, before the new engine is switched on (P5 review, QA-P5-02, CQ-P5-09).** TC-AI-01 must build its inputs with the production `buildInput` (`apps/api/src/forecast/forecast-input.ts`), deliveries included, instead of the backtest's `inputFor`, because a trained model may use the deliveries. Do the same earlier if the orders factor is switched on before Phase 9. Until then `apps/api/test/api/forecast-input-parity.e2e-spec.ts` proves both inputs give the same fc-stat-1.0.0 forecast (`docs/sdd-deviations.md`, P5-T8).

**Closed in P9-T5: rechecked, no change. The formula keeps its season factor (see the next paragraph), and a tank that uses the trained model does not have the problem.** **Open for Phase 9 (P5-T2, P5-T4).** The season factor misses the change of month: fc-stat-1.0.0 divides by the reference month's index (Eq. 3), while the weekday baseline comes from the last 4 weeks. On 02 Nov 2026 the baseline is almost all October sales but the week is forecast with no seasonal change, so a −11% November is not applied. Version D of the backtest (denominator from the months of the baseline days, `docs/forecast-backtest.md`) measured this: MAPE 8.4% against 8.5%, yearly bias −1.5% against −0.7%. Not shipped; recheck with the trained model.

**Measured on real data (P9-T4, Entry 147): no change to the formula.** On UK fuel sales, 1 Jan to 27 Sep 2026, version D has a MAPE of 7.30% against 7.45% and a bias of −2.6% against −3.1%; on the same months of 2025, 6.77% against 6.74%. The gain is small and not stable. The trained model `fc-ml-1.0.0` has 4.79% and a bias of −0.2%, so the season question goes away when it is switched on.

**Measured on real data (P9-T4, Entry 147): the confidence and the band of fc-stat-1.0.0.** The confidence is honest between series (error 10.5% under 70, 5.0% at 90 or more; rank correlation −0.77), but it says little about single days (−0.12). The band holds 75.4% of the real sales instead of 80%, and only 64% where the confidence is 90 or more: too narrow when the formula is very sure. Measured only.

**Closed in P9-T5: (1) each tank has its own widening, from its last 56 days; (2) the rule stays, stricter: the model must be at least 10% better.** **Open for the engine of P9-T5 and later (P9-T4).** (1) The range of `fc-ml-1.0.0` holds 78.9% on average, but only 55% of the 352 series are believable for 80%: one widening for all is too narrow for difficult stations and too wide for easy ones. (2) The safety rule (formula when the model was worse over the last 56 known days) cost 0.03 points and did not help on 2026: decide if it is still wanted as an insurance.

**Open, after the release (P9-T5).** The model `fc-ml-1.0.0` learned from UK areas. For real stations it needs **a new training with their own sales** (at least one year, better two), the holidays and Ramadan of the country, then a new version and a new model card. Until then the choice for each tank protects the forecast: a tank uses the model only where it was clearly better.

**Open, measured only (P9-T5).** The model needs 84 days in a row with sales before it can be chosen. One missing day keeps the formula for 12 weeks. If real sales files have holes, decide how to fill or skip them (this also needs a new check of the errors).

**Open for P8-T9, Ponytail pass (P5-T2, P5-T3).** The forecast parameters (`StatParams` in `apps/api/src/forecast/engine/stat/fc-stat.params.ts`) have switches that only the backtest uses:

- `holiday.mode: 'fixed'` with `holiday.excludeFromBaseline: false`: version B, the plain SDD formula.
- `season.denominator: 'baseline_days'`: version D, measured only.
- `confidence.cvMethod: 'same_weekday'` with `band.baselineError: false` and `band.growthPerDay: 0.05`: S0, the SDD's Equations 8 and 10.
- `band.growthPerDay: 0.05` alone: S2.

fc-stat-1.0.0 never uses them. Decide then whether they stay in the engine or move into the backtest (`apps/api/test/backtest/`).

**Closed in P6-T0 (P4 review, P5-T7, P5-T8).** The local API tests fail on Prisma's migration lock (P1002, "Timed out trying to acquire a postgres advisory lock", 10 s) when many test files start together: each file creates its own schema and runs `prisma migrate deploy` (`apps/api/test/support/test-app.ts`), and every deploy waits for the same advisory lock. First seen once in Phase 4 (coverage run). In P5-T8 the API tests and the coverage run failed on it four times in a row, each time in a different file before any test ran; every such file passed when run alone, so the local coverage report could not be written. Find a real fix, for example migrate one template schema once and copy or reuse it for each file, not only a longer timeout. **Done:** Prisma Migrate takes one advisory lock with a fixed key (`pg_advisory_lock(72707369)`) for every deploy, whatever the schema. `test/support/test-app.ts` now sets `PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK=1` (Prisma ≥ 5.3.0, still documented for v7) for the deploys of the per-file test schemas only: each file has its own new schema, and no migration changes anything shared by the whole database (no roles, default privileges or extensions). Checked on Prisma 7.10.1: with the lock held by another session, a deploy with the variable finished in 6.3 s and one without it failed with P1002. The dev database, the seed, Docker and CI deployments keep the lock. Proof: `pnpm test:api` 3 times in a row (119 s, 116 s, 124 s; 124 s before the fix) and the coverage run, all green, no P1002.

**Closed in P8-T2.** The demo test "edit a delivery window" failed once in P8-T1 and once in P8-T2 (Edge). Cause of the P8-T2 failure (the P8-T1 one left no trace), in the test only: it asked for the Stations page right after the click on "Log in"; when the login page made its own jump to `/network` a few milliseconds later, the test stayed on the network page. It now waits for that jump, as the other tests do (30 of 30 repeats passed). The screen was right.

**Closed in P8-T4 (P4-T5, P5-T3, P5-T8): the cause is not Firefox.** In the 60 CI runs of December 2026 the Firefox tests always took 165 to 218 s. The three slow runs lost 821, 775 and 649 s in the step before them, where `apt` downloads system libraries (28 Dec 2026: 274 s in the step that installs the browser). GitHub's machine already has these libraries, so CI no longer downloads them. The station picker timed out once and never again. E2E on Firefox was sometimes slow or flaky:
- the forecast-screen test timed out waiting for the station picker search box once (Dec 2026), and passed 5 of 5 on rerun;
- about 17 minutes instead of the usual 3–4 on 23 Dec 2026 (P5-T3, pull request #22), and passed;
- 14 min 40 s on 24 Dec 2026 (P5-T8 review fixes, commit 3a6f636), the third slow run, with the web app unchanged, and passed.

**Closed (Entry 143): the command `first-admin` makes the first administrator (docs/installation-guide.md).** P8-T3, Entry 136: no first administrator without the demo data. With `SEED_ON_START=false` the database starts empty, so nobody can log in, and no page or command makes the first account. A real installation would need one, for example a command that asks for a login and a password.

**Closed in P8-T6 (P8-T4): two answers ERR-SYS-01 when a plan was made on a very slow computer** (29 Dec 2026, on the battery, with three browsers and up to six APIs). Two causes were possible, and both are gone. The time limit of the search started only when the worker thread was ready, so on a slow computer its answer came after the 13 s the API waits; now it counts from the request, and the best plan found comes in time. And Prisma gave up a transaction after 5 s, or after 2 s without a free connection; the limits are now 20 s and 10 s. If a plan still takes too long, the answer is ERR-PLAN-03 with its own sentence, never a 500. Tests: `plan-solver.spec.ts`, `plans-worker.e2e-spec.ts`, `database-time-limit.e2e-spec.ts`, and `perf/run.sh slow` (the API with 5% of a processor).

**Closed (Entry 144): a key pressed just after another fuel or station was chosen could be lost.** The browser test "UC-04" by keyboard failed once in Chrome (run 52636210930). The page was wrong, not the test: the address changed at once, but React Router drew the page later (21 ms on a fast computer, about 400 ms on one 10 times slower), and until then the old "Show as table" button could still take a key or a click, then disappeared with it. The forecast page now changes in the same moment as its address (`flushSync` in `ForecastPage.tsx`); test "another fuel: the old forecast is gone before the next key or click" (`e2e/real/forecast.spec.ts`).

**Closed in P8-T6: an arrow key that sometimes did nothing after a stop was lifted by keyboard.** The drag library starts to listen to the keys in a timer, a moment after the lift; a key pressed before that was lost (36 of 148 fast drags; 0 of 2,720 after the fix, in Chrome and Firefox). Such a key is now kept and given to the drag (`stop-keyboard-sensor.ts`).

**Open, speed with many users (P8-T5, measured, not started).** The API reaches about 30 requests a second, between 20 and 40 users, because its processor is full; the database is not. With 40 users and more, a new plan or a change of a quantity can wait more than 10 s, since plans are calculated one at a time, and the seventh is refused with 429. With 20 users, an edit of a quantity can take more than 2 s, and the four budgets of SDD 5.10.1 are missed on the slower of two machines. To try: measure where the request thread spends its time, then a second API (the rate limits and the plan queue are in memory, so they would need a shared store) or two plans at a time. Numbers: `docs/performance-report.md`.

**Closed (coverage build, Entry 141), the unit tests of the web app:** 90.7% of its lines, from 28.1%; SDD 8.1 asks for 70%. The gate is 70% of lines, 89% of statements and 85% of branches (`docs/quality-report.md`).

**Open, small (P8-T7), a sentence that can pass 25 words.** When a quantity can't be delivered, ERR-PLAN-03 lists every station and fuel with its reason, in one sentence (`fixedRefusalText`). With one station it can reach 33 words, with several more (QA-P8-03). The SRS fixes the beginning of the sentence; a list under it would be clearer.

**Open, from the review of Phase 8 (`docs/reviews/phase-8/`), not blocking.** The other findings were fixed in P8-T7.

- **QA-P8-01, the unit tests of the web app:** closed, the item above.
- **CQ-P8-01, complex functions, for B7:** 19 functions of the web app are above 10, and 14 of them have grown since the MVP (`Planner` from 18 to 26). The numbers are now true. They are split after they have unit tests, so that nothing breaks unseen.
- **QA-P8-06, scripts without a test:** `perf/report.mjs`, `.zap/full-report.mjs` and `.zap/full.sh` calculate reported numbers. They are not in the product, and to test them they must first be divided into functions. Before the last runs of Phase 9.
- **SEC-P8-05, the rest:** the 90 newest log files are kept, 50 MB each at most. A flood for a long time could still push out older security events. They would need their own file; Venzini runs on one computer, so it can wait.
- **CQ-P8-08, for B7:** the test "is this the demo?" is written in 9 places. A shared constant must not bring the mock into the real build, so it is changed alone and checked with the page size.
- **CQ-P8-09, for B7:** `reloadIfOutdated` also changes the error message; its name does not say so. The behaviour is right.
- **CQ-P8-10, for B7:** small copies between the browser tests, to move into a helper.

**Open, small (P8-T7), SonarCloud S9383:** two promises that nobody waits for, in `LoginPage.tsx` and `mocks/browser.ts`. No effect was seen.

**Open, small (P8-T4).** The switches made of buttons ("Fuel type", "Network / By warehouse", the tanker filter) are read as radio buttons, but the arrow keys don't move between them; Tab and Enter do. Every action has a keyboard path, so AC-18 passes.

**Closed in P6-T5, Build 3b (`plans-races.e2e-spec.ts`).** (P4-T3) Plan generation (8 s limit) must take the day lock only while writing its result, not while computing, or a resources save waiting behind it hits Prisma's 5 s transaction timeout (P2028 → 500).

**Closed in P6-T5, Build 3b (`plans-generate.e2e-spec.ts`, UC-05 flow).** (P4-T6) SRS FR-11 and FR-12 alternative flow (SDD API-07 side effect): after a resources save, a current draft plan built on an older version must show `resources_changed: true` and a "Regenerate" action. The flag lives on the plan read (API-10), so it is tested with the plans in Phase 6.

**Closed in P6-T5, Build 3b (`tc-ai-04c-coverage.e2e-spec.ts`).** (P5-T7, FR-27, TC-AI-04c) Every plan stop gets its reason (`stop.reason`, API-11), medium and low risk included: the TPL-RISK-H family (with H1, H0 and HE), TPL-RISK-M and TPL-RISK-L, with hours rounded down as in API-09, and the FR-27 generic reason (risk level and time to stockout only) when template data is missing. Then turn the todo in `apps/api/test/api/tc-ai-04c-coverage.e2e-spec.ts` ("every medium- and low-risk station has a reason") into a real test that counts stops without a reason (0). The API-09 contract stays as it is: today it gives a reason only for high-risk tanks (16 seeded stations, 5 medium and 11 low, have none).

**Closed in P6-T5, Builds 3a and 3b.** (P6-T2, Entry 107) The plan contract (API-11 and API-12) has no field yet for three things the routing engine gives: the wait at each stop (`waitMin`, a deviation from FR-78, `docs/sdd-deviations.md`), the tankers left without a driver (FR-35 pairing in ID order) and the ERR-DATA-03 flag (cost not computed because the fuel price or a tanker's consumption is missing). Add them to `packages/contracts/src/plans.ts` and the mock fixtures with the endpoints.

**Closed in P6-T5 (Entry 119): decided, no warning (`docs/sdd-deviations.md`).** No warning is given when a driver of the day is still on an open trip of another plan (a planned trip with no return time). Decide with the endpoints whether plan generation warns about it.

**Closed in P6-T5, Build 3b: the day before's current plan, only once it is decided.** (P6-T1, Entry 107) Carry-over: it was not decided which plan of the previous day gives the stations that were left unserved (the carried-over flag of Equation 16). The quantities are not in question: each station's request is computed from its own tank.

**Closed in P6-T4 (Entries 113, 115 and 116).** Add an **exchange move** to the local search: two served stations of different trips of one warehouse change places. Today, when both trips are nearly full, no station fits on the other one, so the search cannot rearrange them: the most likely cause of both misses on the 20 new instances of `docs/ai-evaluation.md` (instances 14 and 17, cost 5.50% and 47.62% above the optimum), accepted as a known limit for now. Judge the move on instances that were not used before: neither the 10 of TC-AI-03b nor those 20. **Done:** the move is in `local-search.ts`. Instances 14 and 17 are now optimal, and 20 of 20 instances not used before are within the gate (18 without the move). Two of the four conditions fixed before the run failed and are recorded as known limits: `docs/ai-evaluation.md`, "The exchange move".

**Open for later (P6-T4, Entry 113).** The test kit `apps/api/src/testing/routing-kit.ts` gives the ranks 0, 1, 2… instead of 1, 2, 3… (`kitProblem`). The order of the stations is right, but each unserved station weighs 1 too much in key 2 of Equation 23. Kept on purpose: the 10 instances of TC-AI-03b use the kit and must not change. Real plans are not affected: their ranks come from ALG-03. `objective.spec.ts` sets its own ranks.

**Closed in the Phase 6 review (CQ-P6-13, Entry 124).** SonarCloud listed 11 style remarks on PR #24. 8 are fixed, and S5906 is gone with the code it was about. Two stay, both in `packages/contracts/src/random.ts`: `codePointAt` (S7758) would change the pinned sample data, and `Number.parseInt` (S7773) brings nothing in a file that must not change. To do by hand: mark these two as accepted in SonarCloud.

**Open for Phase 9 (P6-T1, Entry 110).** When an order is larger than any tanker of its warehouse, the size cap fills the deciding fuel first, so the second fuel can get 0 L (listed unserved, reason `capacity`); look at this again with real data.

**Closed in P8-T2 (P6-T5, Entry 119).** The screens do not show the new plan fields yet: the wait at each stop, tankers without a driver, missing cost, data unavailable, another warehouse, partly served. The unserved list also needs a second sentence for a station that receives only one of its fuels: TPL-UNS-01 says "is not served today", which is not true for it.

**Closed in P8-T3 (P6-T3, Entry 107): one decimal is right (Entry 135).** The planner already shows one decimal. Distance totals are stored in hundredths of a km; the screens show them with 1 decimal ("123.4 km").

**Open for Phase 8 (P6-T3, Entry 107).** There are 8 route color tokens; with more than 8 tankers in a plan the colors repeat. Decide how a 9th route is told apart (label or pattern).

**Closed in P6-T0 (P5 review, CQ-P5-02).** Move the ALG-08 sentence filling into an `explanation/` module (MOD-EXPL, SDD Appendix B): the forecast sentences of `apps/api/src/forecast/forecast-explanations.ts` and `highRiskReason` of `apps/api/src/risk/network-view.ts`. Phase 6 needs the TPL-RISK-H family for every plan stop (FR-27), so do it before the plan uses them (`docs/sdd-deviations.md`, P5-T8). **Done:** `apps/api/src/explanation/` holds `forecast-explanations.ts` and `risk-reasons.ts` (`highRiskReason`) with their tests; Forecast and Risk import it, never the opposite. A move only: no sentence, template version or result changed, and TC-AI-04b and TC-AI-04c pass unchanged (`docs/sdd-deviations.md`, P5-T8, P6-T0).

**Open for Phase 8 (P5 review, SEC-P5-02).** API-19 has no minimum group size: if a warehouse ever served a single station with a tank of a fuel, its total would reveal that station's forecast to a dispatcher (D-17). Add a minimum group size, or a warning when a warehouse has only one station for a fuel (master data, API-P2). The seed has at least 6 stations per warehouse, so it cannot happen today (`docs/sdd-deviations.md`, P5-T8).

**Open for Phase 8 (P5 review, CQ-P5-03).** Three helpers add days to a local date: `nextDay` in `apps/api/src/risk/risk.service.ts`, `addDays` in `apps/api/src/forecast/engine/stat/days.ts` and `addDays` in `apps/api/src/testing/forecast-engine-rules.ts`. Keep one, in `apps/api/src/data/dates.ts`. Not fixed in Phase 5: they give the same answer, and the change crosses the engine, the risk service and the test rules for no change in behaviour.

**Open for P8-T9, Ponytail pass (P5 review, CQ-P5-05).** `gapShare` (`apps/api/src/forecast/engine/stat/confidence.ts`) is exported but used only by its test; `statistical-engine.ts` computes the same share inline. Use it there or stop exporting it. Not fixed in Phase 5: it is engine code with no change in behaviour, and it belongs with the P8-T9 engine clean-up above.

**Watch (P5 review, CQ-P5-08).** `evaluate` in `apps/api/test/ai/forecast-evaluation.ts` is at complexity 10, the lint limit, with four nested loops. Split it (for example one function per held-back week) if it ever needs another condition. Not changed in Phase 5: it is test code and lint passes.

**Open for Phase 8 (P4 review, CQ-P4-02).** Comments out of date: `apps/api/src/resources/resources.module.ts:15` lists P4-T1 to P4-T4 but not P4-T5 (API-P3 trips list); the JSDoc blocks at `apps/api/src/resources/resource.service.ts:40` and `:54` run past 100 columns. Add P4-T5 and re-wrap.

**Open for Phase 8 (P4 review, CQ-P4-03).** `DayQuery` (`packages/contracts/src/resources.ts:106`) checks the `:day` path value, not a query, and is identical to `PlanDayQuery` (`packages/contracts/src/plans.ts:156`). Keep one `DayParam` in `common.ts` for the path, `TripsQuery` and `PlanDayQuery` (optionally a `ZodParam` decorator).

**Open for Phase 8 (P4 review, CQ-P4-04).** The `TripRecord` test builder is copied in `apps/api/src/resources/trip.rules.spec.ts:29` and `trip.service.spec.ts:31` (a jscpd clone). Export one `tripRecord(over)` from `apps/api/src/testing/` (next to `sm-03.ts`) and use it in both.

**Open for Phase 8 (P4 review, CQ-P4-05).** `apps/web/src/mocks/handlers/util.ts` now only re-exports `displayDay` from `@venzini/contracts`. Import it from the contracts in its importers and delete `util.ts`.

**Closed in P8-T1 (P4 review, QA-P4-03).** One side of the new `UpdateTripRequest` error mapping (`packages/contracts/src/resources.ts:144-145`) is never tested. Add a case in `packages/contracts/src/validation.test.ts` with a non-object body that checks the message is not "must be true to cancel the trip". **Done:** `validation.test.ts`, with a text, a number and a list as the body.

**Closed in P8-T1 (P4 review, QA-P4-01).** The browser mock has none of the seed's decision-history trips (R-13 to R-39, the routes of the decided plans of 13 Oct to 01 Nov): for a past day, API-P3 lists that day's current decided plan's trips on the API but nothing on the mock, and API-08 on those routes answers 409 on the API but 404 on the mock. So the mock/API parity table has no case for QA-P4-01 (API-08 refuses a trip of a decided plan that is no longer the day's current plan): the table runs from seed data with no set-up step, and neither side holds a planned trip on such a plan (the seed's ones are all returned or cancelled, and the decided-plan trigger keeps a decided plan current). The API test covers the rule (`trips-update.e2e-spec.ts`). Add the history trips to the mock when the web app is connected to the API, then add the parity case. **Done:** the new fixture `history.json` gives the mock the past trips and resources of the seed; the case is in the parity table (`phase-8.ts`, R-34).

**Open for Phase 8 (P4 review).** Review agents can't read the SDD PDF (no PDF tool); give them a text copy or a PDF tool.

**Open for Phase 8.** SonarCloud: nested template literals in apps/api/src/core/prisma/day-lock.ts:13 (readability).

**Closed in P8-T1 (P5-T6).** API-09: the mock (`apps/web/src/mocks/handlers/network.ts`, fixture `packages/sample-data/fixtures/network.json`) and the real API agree on the shape and the meaning: same stations, tanks, levels, %, safety stocks, station and tank risk levels, alert pairs and order, `data_unavailable`, warehouses, tankers and stock (`network.e2e-spec.ts` checks this). Differences to align when the web app is connected to the API:

- Hours: the fixture uses the old fc-sim-1.1.0 forecasts, rounded to whole hours; the API uses fc-stat-1.0.0, rounded down to 0.1 h. 27 of the 38 tanks with a level differ, by up to 14.4 h, but none changes risk level. The alerts are ST014 Diesel 14 → 14.4 h, ST005 Petrol 95 18 → 17.3 h and ST019 Diesel 20 → 17.4 h (sentences 18 → 17 and 20 → 17 hours). ST015 Diesel: 150 h in the fixture, null (lasts the 7 days) in the API.
- `plan_status` on 03 Nov: null in the fixture, `draft` in the API (the seed's PL-2211).
- Station order: the fixture lists stations by region (ST007 before ST006, ST019 before ST009); the API lists them by ID.
- `as_of`: `2026-11-02T07:00:00Z` in the fixture, `2026-11-02T07:00:00.000Z` in the API (the same time).
- Missing data: the mock marks a station "data unavailable" as soon as one tank has no level, and calls a new station's reason "No forecast yet"; the API keeps the known tank's risk and names the fuel ("No Diesel tank level", "No Diesel forecast").
- Alert sentences: the mock rounds hours to the nearest whole hour and has no 1 hour, less than 1 hour or empty-tank sentence (TPL-RISK-H1, H0, HE in the API).
- `tankers_total`: the mock counts the day's resource rows, the API the active tankers.

**Done:** the seed has no plan of 03 Nov any more; the mock follows the API for the order, `as_of`, the missing data and `tankers_total`. The hours of the old forecasts stay, and the three rare alert sentences can't occur with the fixture's levels (`docs/sdd-deviations.md`).

**Closed in P8-T2 (P5-T6).** Two screen changes for API-09 (not made in P5-T6):

1. `formatHours` (`apps/web/src/lib/format.ts`) rounds to the nearest hour, so a high-risk tank at 23.9 h shows "24 h". The screen must round hours down, like the API (to 0.1 h in hours_to_stockout), so a high-risk tank never shows 24 h.
2. A station with one tank without a level or forecast (`data_available: true` and a `data_unavailable` item) shows its risk and "Tank level unknown." on that tank, but never the reason. `RiskList` and `StationDetails` only show the reason when `data_available` is false. Show the `data_unavailable` reason for any station listed there.

**Open for Phase 8 (P5-T6).** SDD 5.4 dependency table: add RiskModule → ResourcesModule (ResourceService.latestVersion) and the plain read of the day's current plan status, with the module-boundary rules (docs/sdd-deviations.md, P5-T6).

**Dependency updates after Phase 4** (repo check, Dec 2026):

- Merge #13 (npm minor/patch group, 22 updates).
- Dependabot alert #5 (minimatch, low, build tools only): add the pnpm override `minimatch@>=11.0.6 <11.0.10` → `^11.0.10`, in its own `chore(deps)` commit.
- #11 `@hookform/resolvers` 6 → 7 (major, runs in the web forms): read the v7 release notes, rebase, then a manual pass through the forms.
- #10 `jsdom` 30 → 31 and #9 `@testing-library/jest-dom` 7 → 8 (major, test only): read the release notes, rebase, rerun CI.
- **Closed in P8-T3 (overrides in `pnpm-workspace.yaml`):** `semver` GHSA-rfgr-cjwv-66j6 (moderate, 2 advisories in `pnpm audit`, lint tools only): 7.8.5 via `typescript-eslint` › `@typescript-eslint/typescript-estree` (patched in 7.8.6) and 6.3.1 via `eslint-plugin-react-hooks` › `@babel/core` (patched in 6.3.2). The Security job only blocks high or critical, so no override yet; take the fixed versions when Dependabot's minor/patch group brings them, or add overrides in Phase 8.

## 3. Not planned (SRS §20)

Never part of Venzini: price setting or equipment control; driver accounts or screens; automatic approval or dispatch; LLMs, chatbots, agents or free-text generation; editing or deleting decision-log entries; manager editing of tankers, drivers or warehouse stock; loading at another warehouse; split deliveries; mobile apps, live tracking or real integrations; FR-10; plan handover to drivers.

## 4. Related documents

- MVP acceptance (AC-21): use cases per role and their tests in [e2e/AC-21.md](../e2e/AC-21.md).
- Every prompt of the build, step by step: [prompt_log.md](prompt_log.md).
- The path from the MVP to v1, slice by slice: SDD §7.4.

✅ **Done in P7 Build 2 (P6-T5, Entry 120).** `comparison` of API-11, API-12 and API-P2 is always null: fill it for an edited plan when the edits are built (API-13).

**Done in Phase 7 (P6-T5, Entry 120; Build 4a).** The mock/API parity table of the plans has the 409 cases of decided and partly decided days, with API-15 and API-16.

**Closed in P8-T3 (P6-T5, Entry 120): nginx waits 75 s.** Plans are calculated one at a time, so a request can wait for its turn. Set the proxy's waiting time above the longest wait expected.

**Open for later (P6-T5, Entry 120).** A partly served fuel does not say why (stock or tanker size): the engine does not give the cause.

**Closed in the Phase 6 review (SEC-P6-01, SEC-P6-02, Entry 124).** A NUL character (`%00`) or a badly encoded ID (`%FF`) in the path answered 500 instead of 404. One `@IdParam` for every free-text ID, and the exception filter for `%FF`. The same fault in the login field now answers 401 like any wrong login.

**Closed in P8-T2 (P6-T5, Entry 122).** On a plan of a later day, the page says from which day the hours to stockout are counted: the plan ranks by the hours left on the delivery day, but shows the hours of API-09, counted from the first forecast day.

**Closed in P8-T8 (P6-T6, Entry 122): the CI job Docker.** CI never builds the Docker images. The `migrate` image could not seed an empty database from P3-T2 until P6-T6 (the seed imports a file of `src` that the image deleted), and no check saw it. Add a CI job that builds the stack, waits for it and logs in.

**Open after the Phase 6 review (Entry 124).** Findings left for later; details in `docs/reviews/phase-6/`.

- ✅ **Phase 7 (start), CQ-P6-02 (rest), done in P7 Build 1:** split `plan-validator.ts` by subject (loads, times, stock, costs). The new files keep the rule: only `routing-types` is imported.
- ✅ **Phase 7, QA-P6-05, done in P7 Build 2:** race tests with a second plan of version 1 made current during the calculation, and with only the resources locked.
- ✅ **Phase 7, CQ-P6-05 and CQ-P6-08 (rest), done in P7 Build 1:** one `costFromStored` in the cost module for the shown costs of `plan-view.ts`; use `costFlag` in `notesOf`, or say that it exists for the validator.
- ✅ **Phase 7, CQ-P6-06, done in P7 Build 1:** split `planningProblem` and `planRows`; the replans need parts of both.
- ✅ **Phase 7, CQ-P6-16, done in P7 Build 1:** `VenziniError` takes `{ field, details, variant }` instead of five arguments in a row, at the first task that needs a second variant.
- **Done in Phase 7 (Build 3), SEC-P6-03, the queue:** one plan calculation per user, at most 5 waiting, 429 ERR-API-02 beyond, for a new plan and for the re-plans.
- **Closed in P8-T6, SEC-P6-03:** a time limit on database queries: PostgreSQL stops a query after 10 s, the wait for a lock included (`database-time-limit.e2e-spec.ts`).
- **Closed in P8-T2, the reason of a rejected station:** the web shows every unserved station with TPL-UNS-01 around its reason, so a rejected one reads "… Not dispatched … It moves up in tomorrow's plan", which is not true. Show TPL-UNS-02 alone.
- **Closed in P8-T6, SEC-P6-04:** the routing worker may use 128 MB of heap (`resourceLimits`). Measured with `perf:memory`: a plan of 100 stations needs 16 MB, one of 300 needs 24 MB. Beyond the limit only the worker ends, and the answer is ERR-PLAN-03.
- **Closed in P8-T1, SEC-P6-05 (found while fixing SEC-P6-01):** a NUL character in a free-text body field (user name and new login, station name and region) answers 500 instead of 400. Admins and managers only; nothing is stored. Best fixed once in the contracts, for every text field. The note of a decision (API-15) already refuses it with 400 (Phase 7, Build 4a). **Done:** `noNul` on every text of every request, login included; `security-attacks.e2e-spec.ts` finds a new text field that forgets it.
- **Closed in P8-T2, approvals no longer served (Phase 7, Build 4a):** the approvals page (`replanSummary` in `apps/web/src/pages/approvals/ApprovalsPage.tsx`) must show the new list `no_longer_served` of API-15, with the risk level. A quantity edit (API-13) has no such list in its answer: say it there too, or decide that the unserved list is enough.
- **Closed in P8-T2, the history page (Phase 7, Build 4b):** the full entry of the API has more than the mock's (window, driver, trip, warehouse, fuel names, every trip of a whole plan). Decide what `EntryPanel` shows, and check its reading of both shapes (`compareSnapshots` in `apps/web/src/features/history/history.ts`).
- **Later, the search of the history (Phase 7, Build 4b):** its time grows with the log (80 ms at 10,000 entries, limit 200 ms). Measure again above 20,000 entries.
- **Phase 8, CQ-P6-04 with CQ-P5-03:** one `firstForecastDay`, with `addDays` and `localDate`, in `apps/api/src/data/dates.ts`, for `PlanService` and `RiskService`.
- **Phase 8, CQ-P6-11 (rest):** move the refusals of the mock's API-11 handler into one function, so its complexity exception shrinks.
- **Phase 8, CQ-P6-17 (rest):** a compare function for the `.sort()` calls of older files, `apps/api/src/data/engine/select-matrix.ts` included.
- **P8-T9, CQ-P6-03:** move the moves of `local-search.ts` to `moves.ts` and name the states of `shakes`. The order of the random draws must not change; run the evaluation again.
- **P8-T9, CQ-P6-10:** filter "requested litres above 0" once, in the `Network` constructor.
- **With the file splits, CQ-P6-12:** clearer names for `Trip`, `pair()`, `View`, `Network` and the three test kits.
- **Later, QA-P6-06 (rest):** a test for missing unloading times (`planning-input.repository.ts`): the seed always has them, and the result is a safe 500.

**Open after the Phase 7 review (Entry 131).** Findings left for later; details in `docs/reviews/phase-7/code-quality.md`.

- **Phase 8, CQ-P7-02:** split the mock's API-13 handler and the `ImpactBar` component, and correct the numbers in their complexity comments.
- **Phase 8, CQ-P7-04:** move the building of the log entries out of `decision.service.ts`.
- **Phase 8, CQ-P7-05:** look up the fuel names in one place instead of seven.
- **Phase 8, CQ-P7-06:** write "the shown total is the sum of the shown route costs" once for `stored-result.ts` and `plan-view.ts`; the validator keeps its own copy.
- **Phase 8, CQ-P7-07:** one `tripKey`, `tankKey` in `stored-result.ts`, and one exported `NO_CONSTRAINTS`.
- **Phase 8, CQ-P7-08:** one `loadsOf`, one `excessText` and one `timeOf` instead of the copies in the edit code.
- **Closed in P8-T1, CQ-P7-09:** the mock fills its edit sentences from the templates and finds an edit by its IDs, not by its text.
- **Phase 8, CQ-P7-13:** clearer names for the fixed-litres rules of the engine, with P8-T9; run the evaluation again.
- **Phase 8, CQ-P7-14:** split `plan-calls.ts` and `plan-edits.e2e-spec.ts`, and share the set-up of the migration tests.
- **Phase 8, found in P8-T1:** a missing value of a fixed list (`role` of API-04, `level` of API-19) answers ERR-VAL-02 "Invalid option: expected one of …" instead of ERR-VAL-01 "… is required" (SRS 14.2). Both sides do the same, and the screens always send a value. Fix in `isMissing` (`packages/contracts/src/validation.ts`).
