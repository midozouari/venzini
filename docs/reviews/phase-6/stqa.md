# STQA review – Phase 6 (Routing + Cost)

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| nitpick | 6 | 25 Dec 2026 | bee7777 |

| Metric | Value |
| ------ | ----- |
| Statements % | 97.58% (3,589 / 3,678) |
| Branches % | 93.96% (1,791 / 1,906) |
| Defects found | 6 (0 High, 2 Medium, 4 Low) |

`pnpm test:cov`: 117 files, 2,016 tests, all passed, none skipped (226 s). `pnpm test`: all passed (API unit 985, web 176, contracts 96, sample-data 64, config 2, guard 82).

## Gates

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| Statements | ≥ 80% | 97.58% | pass |
| Branches | ≥ 70% | 93.96% | pass |
| Engine lines (`src/**/engine/**`) | ≥ 80% | threshold met; `routing/engine` 99.58%, lowest engine folder (`forecast/engine/stat`) 98.61% | pass |
| Routing module lines (`src/routing/**`, P6-T7) | ≥ 80% | threshold met; `src/routing` 97.49%, `routing/engine` 99.58% | pass |
| Complexity | ≤ 10 per function | `pnpm lint` clean | pass |
| Forecast MAPE, bias, band (TC-AI-01) | ≤ 15%, ≤ 5%, ≥ 75% | gated tests passed | pass |
| Duplication | < 3% | measured by tidy, see `code-quality.md` | – |

Security scans are not part of this review. Load, stress and soak tests are planned for Phase 8.

## Techniques used

| Technique | Used? | Example test |
| --------- | ----- | ------------ |
| Equivalence partitioning | yes | `plans-worker.e2e-spec.ts`: a worker that crashes, exits, is missing, or never answers |
| Boundary value analysis | yes | `config.spec.ts:61` (min, max and just outside, for each `ROUTING_` setting); `plan-solver.spec.ts:60` (1 ms before the limit, then the limit); `local-search.spec.ts:159` (window 347 refused, 348 allowed) |
| Decision tables | yes | `allocation.spec.ts:57` (rule a: which warehouse, which fuel follows) |
| State transitions | yes | `insertion-local-search-planner.spec.ts:108` (no trip, first, second, full); `plans-generate.e2e-spec.ts:294` (draft, edited, partly decided, decided) |
| Use cases | yes | `uc-05-plan.flow.e2e-spec.ts` |
| Statement and branch coverage | yes | the gates above |
| Gray box, database-aware | yes | `plans-races.e2e-spec.ts:22` (`pg_stat_activity`, `pg_locks`), `:175` (every stored row compared after a failed write) |

Every technique the plan places in P4–P6 is present.

## Findings

### QA-P6-01 – No test starts the worker the way production does

- **Severity:** Medium
- **Where:** `apps/api/src/routing/plan-worker-starter.ts:11`
- **Evidence:** `return new Worker(join(__dirname, 'plan-worker.js'), { workerData: job, env: {} });` has 0% coverage. Every API test replaces this class with `TsPlanWorkerStarter` (`test/support/test-app.ts:177`), which runs the TypeScript file through tsx with another environment. `perf:plans` replaces it too (`test/perf/plan-speed.perf.ts:27`) and is not in CI. CI builds the API (`ci.yml:292`) but never generates a plan with the result. The compiled worker was only checked by hand (`docs/ai-evaluation.md`, memory of the real image).
- **Why it matters:** if the file is renamed, moved by the build or cannot load with an empty environment, every generation answers 500 in production while all 2,016 tests stay green (API-11, UC-05, ADR-13).
- **Suggested fix:** after the build step in CI, run one small check that loads the compiled `PlanWorkerStarter` and `PlanSolver` from `dist` and solves one small problem.
- **When:** fix now. The whole phase depends on this line, and the check is small.

### QA-P6-02 – No test protects what the exchange move brought

- **Severity:** Medium
- **Where:** `apps/api/test/ai/tc-ai-03-constraints.spec.ts:46`, `apps/api/test/ai/small-instances.ts:26`
- **Evidence:**
  - TC-AI-03 asks only for `better > 0` and `served > 0`. The recorded results are 96 better plans and 1,281 stations served.
  - Instances 14 and 17, the reason for the move (17 was 47.62% above the optimum), are used only by the manual report `eval:routing`, never by a test.
  - By the numbers of `docs/ai-evaluation.md`, a planner without the move passes all 10 instances of TC-AI-03b with seed 42 and gives the same SC-01 plan. `local-search.spec.ts` tests the move through `improve()`, not through the planner. So a planner that stopped using it would, by these numbers, pass every gate (deduced, not tried: reviewers cannot change code).
  - In all 10 gated instances the optimum leaves no priority unserved, so the gate never checks a case where a station must be left out. Known instance 10 is such a case (2 / 2).
- **Why it matters:** the gates prove valid plans, not that the plan quality written in the document still holds (AIC-03, SRS 16.3).
- **Suggested fix:** add known instances 10, 14 and 17 as regression tests through the planner (same 5% limit, named as known cases, not as new proof), and add minimum values close to the recorded TC-AI-03 results. Leave the 10 gated instances unchanged. Add the "no station left out" point to the limits in the document.
- **When:** fix now. The helpers exist, and Phase 7 will build on this planner.

### QA-P6-03 – The "stopped early" check uses an old number and cannot fail

- **Severity:** Low
- **Where:** `apps/api/test/ai/worker-same-plan.spec.ts:40`
- **Evidence:** `expect(outcome.result.stats.evaluations).toBeLessThan(16_736);`. 16,736 is the full SC-01 search before the exchange move. The full search now uses 15,411 (`docs/ai-evaluation.md`), so a search that was never stopped would also pass this line. Line 39 (`timeLimited` is true) still checks the stop flag.
- **Why it matters:** the test says "stopped early", but its only measure of that proves nothing.
- **Suggested fix:** compare with the evaluations of the direct SC-01 run in the same file, not with a fixed number.
- **When:** fix now, one line.

### QA-P6-04 – The queue test counts too late

- **Severity:** Low
- **Where:** `apps/api/test/api/plans-races.e2e-spec.ts:118`
- **Evidence:** `expect(started).toBe(0);` runs before `solver.during = count;` (line 120). Nothing can raise `started` before the check, so it is always 0. Without the queue the test would still fail later (`started` stays 0 at line 124, or the first request gets 409), but only if the second request arrives within the fixed 300 ms. If it arrives later, the test passes without proving that it waited.
- **Why it matters:** "one after the other" (SDD 5.10.3) is really proved by `plan-queue.spec.ts:7`, not here.
- **Suggested fix:** set the counter before sending the second request, and wait until that request has reached the queue instead of 300 ms.
- **When:** fix now, a few lines.

### QA-P6-05 – "Replaced meanwhile" never uses another plan

- **Severity:** Low
- **Where:** `apps/api/test/api/plans-races.e2e-spec.ts:94`, `apps/api/src/routing/plan.service.ts:70`
- **Evidence:** the test only sets `is_current = false`, so the day has no current plan at all. The real case is another plan with another ID and the same version 1. If `samePlan` compared only the versions, both cases of the test would still pass. In the same way, `decide()` (`test/support/plan-suite.ts:110`) always sets the plan status and the resource lock together, so the `isDayLocked` check at `plan.service.ts:205` is never tested alone.
- **Why it matters:** NFR-26, no lost edit. Today the queue makes this case impossible with one API instance.
- **Suggested fix:** add a case where a second plan with version 1 becomes the current one during the calculation, and a case with only the resources locked.
- **When:** later, in Phase 7: edits, decisions and new plans after a rejection make these cases possible, and the endpoints will create them without SQL.

### QA-P6-06 – Some safety checks of the validator have no test

- **Severity:** Low
- **Where:** `apps/api/src/routing/engine/plan-validator.ts:173`, `:207`, `:483`
- **Evidence:** three reports never run in the tests: litres in a compartment without a fuel, a route through a point without distances, and a fuel listed unserved but not requested. The test "has a case for every rule it checks" (`plan-validator.spec.ts:305`) compares rule names only, and BR-31, BR-25 and COMPLETE already have other cases. Also untested: the error for missing unloading times (`planning-input.repository.ts:20`).
- **Why it matters:** the validator is the last check before a plan is stored (ERR-SYS-02). TC-AI-03's "0 violations" is only as good as each check.
- **Suggested fix:** add three rows to the table of `plan-validator.spec.ts`, and one test for the missing parameter.
- **When:** fix now for the three rows. The missing parameter can wait: the seed always has it, and the result is a safe 500.

## Known items, judged from the testing side (not counted above)

- **NUL character in path IDs** (`docs/backlog.md:288`): Low, fix now. It breaks the 404 contract, but touches no data. The test "every payload as the ID → 4xx" (`security-attacks.e2e-spec.ts:155`) misses it because `SQL_PAYLOADS` has no `%00`; only `plans-generate.e2e-spec.ts:199` tests it, for plans. One shared check for all path IDs can replace the special case in `plan.service.ts:121`, with `%00` tested on every route that takes an ID.
- **11 SonarCloud remarks** (`docs/backlog.md:201`): style only, no wrong behaviour and no missing test. Later. `checkClosest` is well covered, so it can be split safely; `packages/contracts/src/random.ts` must keep its pinned hash.

## Checked and found fine

- **Races:** each one is forced by a step that runs during the calculation. They would fail if the behaviour broke: no open transaction and no lock while calculating, the write waiting for the day lock, resources saved meanwhile, a day decided meanwhile (both texts), an edited plan. Every refusal compares all stored rows.
- **All or nothing (TC-REL-02):** the failure is caused in the last table written, and the old plan stays current.
- **Worker failures:** crash, exit without an answer and missing file are real worker threads. The tests check the answer, the logged cause, that nothing is stored and that the next plan works. After every test, no worker may be left running.
- **No answer:** a real endless loop, stopped after the limit; the health check answers during it. The exact limit is tested with a fake timer.
- **Shutdown:** a running plan is given up, a waiting one is refused, and a plan being saved is saved. In the HTTP test the refusal of the waiting plan could also come from `PlanSolver`; `plan-queue.spec.ts:39` proves the queue's own part.
- **Same plan from the worker:** compared strictly with the engine called directly, on four scenarios.
- **TC-AI-03:** the validator imports only shared types (tested). Each of the 9 planner rules is switched off once and the validator catches it (`removed-checks.spec.ts`).
- **TC-AI-03b:** the optimum comes from an exhaustive search that does not call the planner, and a plan better than the "optimum" would fail the test.
- **Known limits in `docs/ai-evaluation.md`:** they are written openly, including the two failed conditions and seed 42 only. The missing point is in QA-P6-02.
- **Cost:** the SDD 5.9.5 examples, rounding ties, missing price or consumption, and totals equal to the sum of the shown costs (AC-16).
- **Migration:** run on a database that already has plans; old rows keep their values and decided plans stay read-only.
- **Roles, CSRF and mock parity:** the three plan routes are in the shared route table, and 25 parity cases cover Phase 6. The missing 409 cases are planned for Phase 7.

## Not checked

- The numbers of `docs/ai-evaluation.md` that only `eval:routing` and `perf:*` produce (known and new instances, more seeds, speed, memory): these commands are outside the reviewer's list.
- No code was broken on purpose. "Would this test fail?" was answered by reading the code and the tests.
- The Docker image and the Playwright tests were not run.
- The SDD and SRS PDFs were not opened. Requirement IDs come from the code, the tests and `docs/`.
