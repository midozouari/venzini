# Closed points of the backlog

The history of the [backlog](backlog.md): what was open during the build, and how it was closed. Each text is as it was written at that time. Nothing here is still to do.

**Closed in P8-T1 (P3-T6).** The browser mock of API-04 (`apps/web/src/mocks/handlers/admin.ts`) does not yet refuse to deactivate or demote the last active admin (SRS 12), and does not end sessions on a password reset; the real API does both. Align the mock when the web app is connected to the API. **Done:** the mock follows the API (parity table of Phase 8).

**Closed in P8-T1 (P3-T7).** The browser mock of API-05 (`apps/web/src/mocks/handlers/admin.ts`) differs from the real API in three ways: a `PATCH` with `tanks` replaces the whole tank list, whereas the API adds or updates the listed tanks and leaves the others unchanged (tanks are referenced by sales history and forecasts and are never deleted); a new station gets no serving warehouse, whereas the API rebuilds the distances and sets it (BR-17); and moving or (de)activating a station changes no distances. Align the mock when the web app is connected to the API. **Done:** the mock follows the API; it takes the closest warehouse in a straight line, the API by road (`docs/sdd-deviations.md`).

**Done in P3-T9 (from P3-T8).** `@ZodResponse` only documents a response in Swagger; it does not check it. Today each endpoint stays safe because its service or controller calls the contract's `.parse()` (which drops unknown keys), but nothing enforces that for every endpoint. Add a check that every endpoint's actual response parses against its **strict** contract schema (no extra key at any level), so no field beyond the contract (a hash, a status, a timestamp) can leak, for example a response-validation interceptor or a test that calls every route of the route scan and parses the body strictly. **Done:** `@ZodResponse` now also stores its schema, and the TC-SEC-01 matrix (`security-matrix.e2e-spec.ts`) parses every success body of every route against it, made strict at every level (`test/support/deep-strict.ts`); a route with a success body but no `@ZodResponse` fails too.

**Closed in P8-T1 (P3-T9).** PostgreSQL lets every role create temporary tables by default (`TEMPORARY` on the database for `PUBLIC`), so `venzini_app` can too. The API never uses them, so it is harmless, but least privilege says remove it: add `REVOKE TEMPORARY ON DATABASE ... FROM PUBLIC` to `docker/db/init/01-roles.sh` and `02-test-db.sh`, and add the check to `database-roles.e2e-spec.ts` (`has_database_privilege(current_database(), 'TEMP')` false). Existing local data volumes keep the old right until they are recreated (`pnpm db:down` and `pnpm db:up` with a new volume). **Done:** in both init scripts and in the migration `20261228090000_no_temporary_tables`, so an existing database loses the right with its next migration, without a new volume; tested in `database-roles.e2e-spec.ts`.

**Closed in P8-T3 (P3 review, SEC-P3-02): off unless `SEED_ON_START=true`.** The demo seed is on by default (`SEED_ON_START` defaults to `true` in `docker-compose.yml` and `apps/api/docker-migrate.sh`). Since Phase 3 the seeded accounts can really log in, including the admin `nadia.a`, all with the shared `DEMO_PASSWORD`. A deployment that forgets `SEED_ON_START=false` has a working admin account (OWASP A05). Default to `false` in compose and the script, and set `true` only in the development `.env.example`, or print a loud warning when the seed runs with `NODE_ENV=production`. Check SDD 5.11.2 first, because it names this option.

**Closed in P8-T3 (P3 review, SEC-P3-03): actions pinned by commit, images by digest, both followed by Dependabot.** CI actions and Docker images are pinned by exact tag, not by commit SHA or digest (`.github/workflows/ci.yml`, `zap.yml`: SonarQube scan, pnpm, upload-artifact, cache, gitleaks, ZAP). A tag can be moved, and the new code would run with `SONAR_TOKEN` and `SNYK_TOKEN` (OWASP A08). Pin third-party actions to commit SHAs and the images to digests, with the version in a comment, and let Dependabot keep them current.

**Closed in P8-T3 (P3 review, QA-P3-01): unit tests of `getConfig`; the Docker job of CI starts the real `main.ts`.** The API start-up path has no test: `getConfig` and `loadDotEnv` in `apps/api/src/core/config/config.ts` (57% statements; the cached value and "production skips `.env`" branches) and `apps/api/src/main.ts` (0%). Add a unit test for `getConfig` and a small boot test of `main.ts`, or exclude `main.ts` from coverage on purpose with a comment.

**Closed in P8-T7 (P3 review, QA-P3-02): one unit test each** (`csrf.guard.spec.ts`, `session.guard.spec.ts`, `session.repository.spec.ts`). A few defensive branches are never taken by the tests: the absent-method and absent-IP fallbacks in `apps/api/src/core/security/csrf.guard.ts` and `apps/api/src/auth/session.guard.ts`, and the no-transaction default of `revokeAllForUser` in `apps/api/src/auth/session.repository.ts`. Add one unit case each (a request with no `ip`, a repository call without a transaction).

**Closed in P8-T9 (P5-T1).** No circular import is left in the API, and `pnpm check:imports` fails on a new one.

**Closed in P8-T9 (P4-T1).** `pnpm check:imports` fails on an import between API modules that is not in its list.

**Closed in P5-T4 (P5-T1).** API-10 and API-19 read only `forecast` rows of the bound engine's model version (`fc-stat-1.0.0`), so the seeded `fc-sim-1.1.0` rows are never returned (`test/api/forecasts.e2e-spec.ts`). API-09 reads forecasts in P5-T5 and must keep the same rule.

**Closed in P5-T4 (P5-T2).** `manual_planning` and ERR-AI-01 are removed (not in the final SRS): the `Forecast` contract's `status` is always `ok`; no usable sales is 422 ERR-DATA-01 "Data unavailable for {station}.", which the forecast screen shows instead.

**Closed in P8-T6: the full ZAP scan runs without a login and as each of the three roles (`.github/workflows/zap.yml`).** (P5-T4) The ZAP scan runs without a session on pull requests (every forecast request is 401) and as the admin on schedule (403). Add a scan signed in as the manager (`sara.m`), so API-10 and API-19 are scanned past the login. It writes forecast rows into the CI database.

**Closed (Entry 143, SEC-P5-01): the purge runs in CoreModule every day through the function `purge_old_rows()` (migration `20261229090000_daily_purge`).** The daily purge of forecasts that no plan uses is not built. The runtime role `venzini_app` can no longer delete `forecast` rows (migration `20261223090000_forecast_api`), so the purge needs its own way to delete: a job running as the owner role, or a narrow `SECURITY DEFINER` function, decided when the purge is built. Phase 5 review (SEC-P5-01, Low): until the purge exists, the table only grows. API-09, API-10 and API-19 are GET requests, yet each stores a new forecast row when no stored row matches its inputs (`apps/api/src/forecast/forecast.service.ts`, `ForecastService.make`), for example for each new `ref_date`. The growth is bounded (`ref_date` at most 364 days back, few tanks, manager only for station forecasts, 120 requests a minute per user), but the purge must cover these rows too.

**Closed in P9-T5: TC-AI-01 and TC-AI-01b judge the bound engine with the production `buildInput`, deliveries included; the parity test now compares the whole input.** **Open for Phase 9, before the new engine is switched on (P5 review, QA-P5-02, CQ-P5-09).** TC-AI-01 must build its inputs with the production `buildInput` (`apps/api/src/forecast/forecast-input.ts`), deliveries included, instead of the backtest's `inputFor`, because a trained model may use the deliveries. Do the same earlier if the orders factor is switched on before Phase 9. Until then `apps/api/test/api/forecast-input-parity.e2e-spec.ts` proves both inputs give the same fc-stat-1.0.0 forecast (`docs/sdd-deviations.md`, P5-T8).

**Closed in P9-T5: rechecked, no change. The formula keeps its season factor (see the next paragraph), and a tank that uses the trained model does not have the problem.** **Open for Phase 9 (P5-T2, P5-T4).** The season factor misses the change of month: fc-stat-1.0.0 divides by the reference month's index (Eq. 3), while the weekday baseline comes from the last 4 weeks. On 02 Nov 2026 the baseline is almost all October sales but the week is forecast with no seasonal change, so a −11% November is not applied. Version D of the backtest (denominator from the months of the baseline days, `docs/forecast-backtest.md`) measured this: MAPE 8.4% against 8.5%, yearly bias −1.5% against −0.7%. Not shipped; recheck with the trained model.

**Measured on real data (P9-T4, Entry 147): no change to the formula.** On UK fuel sales, 1 Jan to 27 Sep 2026, version D has a MAPE of 7.30% against 7.45% and a bias of −2.6% against −3.1%; on the same months of 2025, 6.77% against 6.74%. The gain is small and not stable. The trained model `fc-ml-1.0.0` has 4.79% and a bias of −0.2%, so the season question does not exist for the tanks that use it (switched on in P9-T5, only where it was clearly better).

**Measured on real data (P9-T4, Entry 147): the confidence and the band of fc-stat-1.0.0.** The confidence is honest between series (error 10.5% under 70, 5.0% at 90 or more; rank correlation −0.77), but it says little about single days (−0.12). The band holds 75.4% of the real sales instead of 80%, and only 64% where the confidence is 90 or more: too narrow when the formula is very sure. Measured only.

**Closed in P9-T5: (1) each tank has its own widening, from its last 56 days; (2) the rule stays, stricter: the model must be at least 10% better.** **Open for the engine of P9-T5 and later (P9-T4).** (1) The range of `fc-ml-1.0.0` holds 78.9% on average, but only 55% of the 352 series are believable for 80%: one widening for all is too narrow for difficult stations and too wide for easy ones. (2) The safety rule (formula when the model was worse over the last 56 known days) cost 0.03 points and did not help on 2026: decide if it is still wanted as an insurance.

**Closed in P8-T9: the switches stay, the backtest needs them ([Ponytail report](ponytail-report.md)).** (P5-T2, P5-T3) The forecast parameters (`StatParams` in `apps/api/src/forecast/engine/stat/fc-stat.params.ts`) have switches that only the backtest uses:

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

**Closed (coverage build, Entry 141), the unit tests of the web app:** 90.7% of its lines, from 28.1%; SDD 8.1 asks for 70%. The gate is 70% of lines, 89% of statements and 85% of branches (`docs/quality-report.md`).

**Closed, after the release (`docs/reviews/release/`), not blocking.** The points of this list that are done:

**Closed, from the review of Phase 8 (`docs/reviews/phase-8/`), not blocking.** The points of this list that are done:

- **Closed in P8-T9, CQ-P8-01:** no function of the project is above 10, and no exception is left.
- **Closed in P8-T9, CQ-P8-08:** one `__DEMO__`, set in `apps/web/vite.config.ts`; the mock stays out of the real build.
- **Closed in P8-T9, CQ-P8-09:** `reloadIfOutdated` only loads again; `afterPlanError` chooses the message.
- **Closed in P8-T9, CQ-P8-10:** the shared steps are in `e2e/steps.ts`; `words.ts` stays apart.

**Closed in P8-T9, SonarCloud S9383:** `LoginPage.tsx` and `mocks/browser.ts` say with `void` that nobody waits for the promise.

**Closed in P6-T5, Build 3b (`plans-races.e2e-spec.ts`).** (P4-T3) Plan generation (8 s limit) must take the day lock only while writing its result, not while computing, or a resources save waiting behind it hits Prisma's 5 s transaction timeout (P2028 → 500).

**Closed in P6-T5, Build 3b (`plans-generate.e2e-spec.ts`, UC-05 flow).** (P4-T6) SRS FR-11 and FR-12 alternative flow (SDD API-07 side effect): after a resources save, a current draft plan built on an older version must show `resources_changed: true` and a "Regenerate" action. The flag lives on the plan read (API-10), so it is tested with the plans in Phase 6.

**Closed in P6-T5, Build 3b (`tc-ai-04c-coverage.e2e-spec.ts`).** (P5-T7, FR-27, TC-AI-04c) Every plan stop gets its reason (`stop.reason`, API-11), medium and low risk included: the TPL-RISK-H family (with H1, H0 and HE), TPL-RISK-M and TPL-RISK-L, with hours rounded down as in API-09, and the FR-27 generic reason (risk level and time to stockout only) when template data is missing. Then turn the todo in `apps/api/test/api/tc-ai-04c-coverage.e2e-spec.ts` ("every medium- and low-risk station has a reason") into a real test that counts stops without a reason (0). The API-09 contract stays as it is: today it gives a reason only for high-risk tanks (16 seeded stations, 5 medium and 11 low, have none).

**Closed in P6-T5, Builds 3a and 3b.** (P6-T2, Entry 107) The plan contract (API-11 and API-12) has no field yet for three things the routing engine gives: the wait at each stop (`waitMin`, a deviation from FR-78, `docs/sdd-deviations.md`), the tankers left without a driver (FR-35 pairing in ID order) and the ERR-DATA-03 flag (cost not computed because the fuel price or a tanker's consumption is missing). Add them to `packages/contracts/src/plans.ts` and the mock fixtures with the endpoints.

**Closed in P6-T5 (Entry 119): decided, no warning (`docs/sdd-deviations.md`).** No warning is given when a driver of the day is still on an open trip of another plan (a planned trip with no return time). Decide with the endpoints whether plan generation warns about it.

**Closed in P6-T5, Build 3b: the day before's current plan, only once it is decided.** (P6-T1, Entry 107) Carry-over: it was not decided which plan of the previous day gives the stations that were left unserved (the carried-over flag of Equation 16). The quantities are not in question: each station's request is computed from its own tank.

**Closed in P6-T4 (Entries 113, 115 and 116).** Add an **exchange move** to the local search: two served stations of different trips of one warehouse change places. Today, when both trips are nearly full, no station fits on the other one, so the search cannot rearrange them: the most likely cause of both misses on the 20 new instances of `docs/ai-evaluation.md` (instances 14 and 17, cost 5.50% and 47.62% above the optimum), accepted as a known limit for now. Judge the move on instances that were not used before: neither the 10 of TC-AI-03b nor those 20. **Done:** the move is in `local-search.ts`. Instances 14 and 17 are now optimal, and 20 of 20 instances not used before are within the gate (18 without the move). Two of the four conditions fixed before the run failed and are recorded as known limits: `docs/ai-evaluation.md`, "The exchange move".

**Closed in the Phase 6 review (CQ-P6-13, Entry 124).** SonarCloud listed 11 style remarks on PR #24. 8 are fixed, and S5906 is gone with the code it was about. Two stay, both in `packages/contracts/src/random.ts`: `codePointAt` (S7758) would change the pinned sample data, and `Number.parseInt` (S7773) brings nothing in a file that must not change. To do by hand: mark these two as accepted in SonarCloud.

**Closed in P8-T2 (P6-T5, Entry 119).** The screens do not show the new plan fields yet: the wait at each stop, tankers without a driver, missing cost, data unavailable, another warehouse, partly served. The unserved list also needs a second sentence for a station that receives only one of its fuels: TPL-UNS-01 says "is not served today", which is not true for it.

**Closed in P8-T3 (P6-T3, Entry 107): one decimal is right (Entry 135).** The planner already shows one decimal. Distance totals are stored in hundredths of a km; the screens show them with 1 decimal ("123.4 km").

**Known limit, accepted (`docs/known-limits.md`; P6-T3, Entry 107).** There are 8 route color tokens; with more than 8 tankers in a plan the colors repeat. Decide how a 9th route is told apart (label or pattern).

**Closed in P6-T0 (P5 review, CQ-P5-02).** Move the ALG-08 sentence filling into an `explanation/` module (MOD-EXPL, SDD Appendix B): the forecast sentences of `apps/api/src/forecast/forecast-explanations.ts` and `highRiskReason` of `apps/api/src/risk/network-view.ts`. Phase 6 needs the TPL-RISK-H family for every plan stop (FR-27), so do it before the plan uses them (`docs/sdd-deviations.md`, P5-T8). **Done:** `apps/api/src/explanation/` holds `forecast-explanations.ts` and `risk-reasons.ts` (`highRiskReason`) with their tests; Forecast and Risk import it, never the opposite. A move only: no sentence, template version or result changed, and TC-AI-04b and TC-AI-04c pass unchanged (`docs/sdd-deviations.md`, P5-T8, P6-T0).

**Known limit, accepted (`docs/known-limits.md`; P5 review, SEC-P5-02).** API-19 has no minimum group size: if a warehouse ever served a single station with a tank of a fuel, its total would reveal that station's forecast to a dispatcher (D-17). Add a minimum group size, or a warning when a warehouse has only one station for a fuel (master data, API-P2). The seed has at least 6 stations per warehouse, so it cannot happen today (`docs/sdd-deviations.md`, P5-T8).

**Closed in P8-T9 (CQ-P5-03):** one `addDays`, `localDate` and `firstForecastDay` in `apps/api/src/data/dates.ts`.

**Closed in P8-T9 (CQ-P5-05):** the engine uses `gapShare`.

**Closed in P8-T9 (CQ-P4-02):** the comments of the resources module are up to date.

**Closed in P8-T9 (CQ-P4-03):** one `DayParam` in the contracts.

**Closed in P8-T9 (CQ-P4-04):** one `tripRecord` in `apps/api/src/testing/`.

**Closed in P8-T9, CQ-P4-05.** `util.ts` of the mock is deleted.

**Closed in P8-T1 (P4 review, QA-P4-03).** One side of the new `UpdateTripRequest` error mapping (`packages/contracts/src/resources.ts:144-145`) is never tested. Add a case in `packages/contracts/src/validation.test.ts` with a non-object body that checks the message is not "must be true to cancel the trip". **Done:** `validation.test.ts`, with a text, a number and a list as the body.

**Closed in P8-T1 (P4 review, QA-P4-01).** The browser mock has none of the seed's decision-history trips (R-13 to R-39, the routes of the decided plans of 13 Oct to 01 Nov): for a past day, API-P3 lists that day's current decided plan's trips on the API but nothing on the mock, and API-08 on those routes answers 409 on the API but 404 on the mock. So the mock/API parity table has no case for QA-P4-01 (API-08 refuses a trip of a decided plan that is no longer the day's current plan): the table runs from seed data with no set-up step, and neither side holds a planned trip on such a plan (the seed's ones are all returned or cancelled, and the decided-plan trigger keeps a decided plan current). The API test covers the rule (`trips-update.e2e-spec.ts`). Add the history trips to the mock when the web app is connected to the API, then add the parity case. **Done:** the new fixture `history.json` gives the mock the past trips and resources of the seed; the case is in the parity table (`phase-8.ts`, R-34).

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

**Closed in P8-T9 (P5-T6).** The differences with the table of SDD 5.4 are in docs/sdd-deviations.md, P8-T9.

**Closed: dependency updates after Phase 4** (repo check, Dec 2026). Done: the overrides, `@hookform/resolvers` 7, `jsdom` 31 and `jest-dom` 8. Dependabot closed #13 without a merge; its newer groups take its place.

- #13 (npm minor/patch group, 22 updates).
- Dependabot alert #5 (minimatch, low, build tools only): add the pnpm override `minimatch@>=11.0.6 <11.0.10` → `^11.0.10`, in its own `chore(deps)` commit.
- #11 `@hookform/resolvers` 6 → 7 (major, runs in the web forms): read the v7 release notes, rebase, then a manual pass through the forms.
- #10 `jsdom` 30 → 31 and #9 `@testing-library/jest-dom` 7 → 8 (major, test only): read the release notes, rebase, rerun CI.
- **Closed in P8-T3 (overrides in `pnpm-workspace.yaml`):** `semver` GHSA-rfgr-cjwv-66j6 (moderate, 2 advisories in `pnpm audit`, lint tools only): 7.8.5 via `typescript-eslint` › `@typescript-eslint/typescript-estree` (patched in 7.8.6) and 6.3.1 via `eslint-plugin-react-hooks` › `@babel/core` (patched in 6.3.2). The Security job only blocks high or critical, so no override yet; take the fixed versions when Dependabot's minor/patch group brings them, or add overrides in Phase 8.

✅ **Done in P7 Build 2 (P6-T5, Entry 120).** `comparison` of API-11, API-12 and API-P2 is always null: fill it for an edited plan when the edits are built (API-13).

**Done in Phase 7 (P6-T5, Entry 120; Build 4a).** The mock/API parity table of the plans has the 409 cases of decided and partly decided days, with API-15 and API-16.

**Closed in P8-T3 (P6-T5, Entry 120): nginx waits 75 s.** Plans are calculated one at a time, so a request can wait for its turn. Set the proxy's waiting time above the longest wait expected.

**Closed in the Phase 6 review (SEC-P6-01, SEC-P6-02, Entry 124).** A NUL character (`%00`) or a badly encoded ID (`%FF`) in the path answered 500 instead of 404. One `@IdParam` for every free-text ID, and the exception filter for `%FF`. The same fault in the login field now answers 401 like any wrong login.

**Closed in P8-T2 (P6-T5, Entry 122).** On a plan of a later day, the page says from which day the hours to stockout are counted: the plan ranks by the hours left on the delivery day, but shows the hours of API-09, counted from the first forecast day.

**Closed in P8-T8 (P6-T6, Entry 122): the CI job Docker.** CI never builds the Docker images. The `migrate` image could not seed an empty database from P3-T2 until P6-T6 (the seed imports a file of `src` that the image deleted), and no check saw it. Add a CI job that builds the stack, waits for it and logs in.

**Closed after the Phase 6 review (Entry 124).** The points of this list that are done:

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
- **Closed in P8-T9, CQ-P6-04 with CQ-P5-03:** one `firstForecastDay` in `apps/api/src/data/dates.ts`.
- **Closed in P8-T9, CQ-P6-11:** the refusals are in `resourcesForPlan` of the mock.
- **Closed in P8-T9, CQ-P6-17:** every `.sort()` of texts has a compare function; `perf/report.mjs` sorts a `Float64Array`, which needs none.
- **Closed in P8-T9, CQ-P6-03:** the moves are in `moves.ts`, and the phases of a shake have names.
- **Closed in P8-T9, CQ-P6-10:** filtered once, in `Network`.

**Closed after the Phase 7 review (Entry 131).** The points of this list that are done:

- **Closed in P8-T9, CQ-P7-02:** the mock's API-13 handler is four named cases, and `ImpactBar` is a cost and a list of risks.
- **Closed in P8-T9, CQ-P7-04:** `apps/api/src/decision/log-entries.ts`.
- **Closed in P8-T9, CQ-P7-05:** one `fuelNamer` in `apps/api/src/data/fuel-names.ts`.
- **Closed in P8-T9, CQ-P7-06:** one `shownTotal`; the validator keeps its own copy.
- **Closed in P8-T9, CQ-P7-07:** one `tripKey`, one `NO_CONSTRAINTS`, and `tankKey` in `stored-result.ts`.
- **Closed in P8-T9, CQ-P7-08:** one `loadOf`, one `excessText` and one `timeOf`.
- **Closed in P8-T1, CQ-P7-09:** the mock fills its edit sentences from the templates and finds an edit by its IDs, not by its text.
- **Closed in P8-T9, CQ-P7-13:** `wouldLoadHere` and `namedWarehouse`; the evaluation gives the same numbers.
- **Closed in P8-T9, CQ-P7-14:** the set-up of the migration tests is shared; the long files stay whole, by decision of the user.
