# STQA review – Phase 4

| Agent   | Phase | Date        | Commit reviewed |
| ------- | ----- | ----------- | --------------- |
| nitpick | 4     | 09 Dec 2026 | e2e9168         |

| Metric        | Value |
| ------------- | ----- |
| Statements %  | 95.41 |
| Branches %    | 91.74 |
| Defects found | 2     |

Scope: `4e04d06...e2e9168` (API-06 resources read, API-07 save with the day lock and BR-30, API-08 trip times and cancel (SM-03), API-P3 trips list, mock parity, flow tests UC-02 and UC-10). Judged against `docs/stqa-plan.md`: the P4–P6 line (decision tables, state transitions, BVA on the engines, MAPE) plus the gates already in force from P2 and P3. Phase 4 adds no engine and no forecast, so engine BVA and MAPE are planned for P5/P6, not missing here.

## Gates

| Gate                              | Threshold | Measured                                                                 | Result   |
| --------------------------------- | --------- | ------------------------------------------------------------------------ | -------- |
| Statements (apps/api)             | >= 80%    | 95.41% (1185/1242)                                                       | Pass     |
| Branches (apps/api)               | >= 70%    | 91.74% (600/654)                                                         | Pass     |
| Engine lines (`src/**/engine/**`) | >= 80%    | 100% (`src/data/engine`; Phase 4 adds no engine code)                    | Pass     |
| Cyclomatic complexity             | <= 10     | `pnpm lint` clean (no complexity error)                                  | Pass     |
| Duplication                       | < 3%      | Measured by tidy (`pnpm dup`); not repeated here                         | See tidy |
| Vulnerabilities 0 critical/high   | 0         | Snyk, ZAP baseline and Sonar run in CI since P3; firewall's and CI's job | In CI    |
| Forecast accuracy (MAPE <= 15%)   | <= 15%    | No forecast code in this phase                                           | Planned (P5/P6) |

Run: `pnpm test:cov`, API 58 files and 1186 tests, all passed, against the local PostgreSQL (`venzini_test`). Contracts: 94.98% / 85.21% (74 tests). Sample-data: 96.65% / 83.36% (58 tests). Every new API file of the phase (`src/resources/**`, `core/prisma/day-lock.ts`, `core/validation/zod-query.ts`, `data/dates.ts`) is at 100% statements and 100% branches (`apps/api/coverage/coverage-summary.json`).

## Techniques used

| Technique                   | Used? | Example test |
| --------------------------- | ----- | ------------ |
| Equivalence partitioning    | Yes   | `resource-save.rules.spec.ts` "checkRows" (known / unknown / inactive / duplicate per list, with the error path); `resources-save.e2e-spec.ts` "API-07 request checks" (bad day, bad body, unknown and inactive IDs) |
| Boundary value analysis     | Yes   | `resources-save.e2e-spec.ts` stock `-1 / 0, 1 / 2,147,483,647 / 2,147,483,648`, `1.5`; `trip.rules.spec.ts` and `trips-update.e2e-spec.ts` departure = now / now + 1 s, return = departure / + 1 s, return = now / now + 1 s; cancel reason 1 / 200 / 201 chars; `trips-list.e2e-spec.ts` page_size 0 / 1 / 200 / 201, page 0, last page, page past the end; FR-84 rounding at 29 s / 30 s, never −0 |
| Decision tables             | Yes   | `resource-save.rules.spec.ts` "decision table R1-R9" (see QA-P4-02); `trip.rules.spec.ts` and `trips-update.e2e-spec.ts` FR-79 precondition "plan status × approved stop"; role × endpoint for API-06/07/08/P3 |
| State transitions           | Yes   | SM-03 full table, 4 states × 4 requests, shared by `trip.rules.spec.ts` and `trips-update.e2e-spec.ts` (`src/testing/sm-03.ts`, 16 cells, each on a fresh trip in the API test); `resources-lock.e2e-spec.ts` unlocked → saved → locked → refused, and locked → unlocked refused by the database |
| Use-case tests              | Yes   | `uc-02-resources.flow.e2e-spec.ts` (precondition, main flow 1-6, postcondition, alternative and exception flows); `uc-10-trips.flow.e2e-spec.ts` (precondition, steps 1-4, correction, return before departure, read-only postcondition, cancelled trip, roles). Playwright on the real backend is still not wired (planned) |
| Statement / branch coverage | Yes   | 95.41% / 91.74% overall; every new resources file 100% / 100% |
| Gray box (DB-aware API)     | Yes   | `resources-save.e2e-spec.ts` full-copy version rows, earlier version untouched, NFR-26 rollback leaves no row; `resources-lock.e2e-spec.ts` trigger refusal by raw SQL and by the repository (23514, `resource_day_locked`), concurrent saves forced to overlap on the advisory lock become versions 4 and 5 with both changes; `trips-update.e2e-spec.ts` only the trip columns change, plan and stops untouched, same-trip race on `FOR UPDATE` gives one 200 and one 409, the day lock never blocks API-08 |
| Mock / API parity           | Yes   | `PHASE_4_CASES` (`packages/sample-data/src/parity/phase-4.ts`) run by both `apps/web/src/mocks/parity.test.ts` and `apps/api/test/api/mock-parity.e2e-spec.ts`: same status, code and field |

Expected in Phase 4 and missing: none. BVA on the engines and MAPE belong to P5/P6 (planned).

## Findings

### QA-P4-01 – API-08 accepts trips that API-P3 never lists, and no test pins the rule

- **Severity:** Low
- **Where:** `apps/api/src/resources/trip.rules.ts:56-58`; `apps/api/src/resources/trip.repository.ts:71-74`; `apps/api/test/api/trips-update.e2e-spec.ts:80-85`; `docs/sdd-deviations.md` (P4-T5 row)
- **Evidence:** API-P3 lists only routes of the day's **current** plan: `WHERE p.delivery_day = ${day}::date AND p.is_current AND p.status = 'decided'` (`trip.repository.ts:72`). API-08's precondition ignores `is_current`: `if (trip.plan_status !== 'decided' || trip.approved_stops < 1) throw notChangeable(trip);` (`trip.rules.ts:57`; `TripRecord` has no `is_current`). The API-08 test helper builds every trip on a plan copied with `'is_current', false` (`trips-update.e2e-spec.ts:83`) and those PATCH calls answer 200, so the suite relies on API-08 accepting a decided, non-current plan. The P4-T5 deviation note says the API-P3 trips are "the only ones API-08 accepts", which these tests contradict. `trips-list.e2e-spec.ts:131-140` shows such a plan is hidden from the list.
- **Why it matters:** FR-79 / SM-03: the two endpoints of the same trip disagree on which trips exist, and the written rule in `sdd-deviations.md` is not what the code does. Whether a decided plan can stop being current depends on the decision and regeneration rules of Phase 6 (the database only keeps one current plan per day, `plan_one_current_per_day`), so the user impact today is low. The main API-08 suite also never exercises the common case (a trip of the current plan) except through the seeded `R-09` in the day-lock, parity and UC-10 tests.
- **Suggested fix:** Decide the rule (SDD 5.6.3 / FR-79): either refuse a trip of a non-current plan in API-08 with 409 ERR-VAL-04 (add `is_current` to `SELECT_TRIP` and `checkApproved`, plus a row in the precondition decision table), or keep it and correct the deviation note. In both cases build `newTrip` on a current plan by default and add one explicit test for the non-current case.

### QA-P4-02 – Decision table R1-R9 tests a copy of the service's logic, not the service

- **Severity:** Low
- **Where:** `apps/api/src/resources/resource-save.rules.spec.ts:333-401`
- **Evidence:** The table's outcome comes from a test helper, `function decide(request, first)` (`:335-345`), which re-implements the order of `ResourceService.writeVersion` (`checkRows`, then `hasChange` only when not first). It has no BR-30 "day locked" column, although the lock check is the first condition the real save applies (`resource.service.ts:86`). If the service changed the order of its checks or dropped the "not on the first save" condition, this table would still pass. The same file's header calls it "decision table R1-R9 (IDs valid / duplicate / first save / changed / open trip → outcome)".
- **Why it matters:** STQA plan, P4: decision tables. The table checks the rule functions, but the combination it is named for is decided by test code. The risk is reduced because `resource.service.spec.ts` (`:269-350`) and `resources-save.e2e-spec.ts` / `resources-lock.e2e-spec.ts` check the real order (lock before row checks, "nothing changed" only after a first save), so no behaviour is untested; the defect is in what this table proves. A smaller case of the same kind: `trip.service.spec.ts:141-146` "never takes the day lock" mocks `lockDay`, but `trip.service.ts` does not import it, so the assertion cannot fail; the real proof is `trips-update.e2e-spec.ts:403-422`.
- **Suggested fix:** Drive R1-R9 through `ResourceService.save` with the mocked repository already in `resource.service.spec.ts` (outcome = error code or `createVersion` called, plus the warning count), and add the "day locked" column (R10: locked → 409 ERR-VAL-04 whatever the other columns). Rename or drop the vacuous `lockDay` unit case.

### QA-P4-03 – One new contract branch is never taken

- **Severity:** Low
- **Where:** `packages/contracts/src/resources.ts:144-145`
- **Evidence:** Istanbul reports `resources.ts` at 75% branches with line 145 uncovered: `issue.code === 'invalid_union' ? 'must be true to cancel the trip' : undefined`. Only the `invalid_union` side is exercised (`{ cancel: false }` in `trips-update.e2e-spec.ts:185` and the parity table); no test shows that another issue raised at the union level keeps Zod's default message.
- **Why it matters:** The contracts package is above its gates (94.98% / 85.21%), so no gate is at risk. The untested side decides the message of any other top-level API-08 body error.
- **Suggested fix:** One case in `packages/contracts/src/validation.test.ts` with a non-object body (for example a string or `null`) that asserts the message is not "must be true to cancel the trip".

## Checked and found fine

- Coverage gates: statements 95.41% (>= 80), branches 91.74% (>= 70), engine lines 100% (>= 80). All 1186 API tests, 74 contract tests and 58 sample-data tests pass; `src/testing/**` (including the shared `sm-03.ts`) is excluded from coverage on purpose (`vitest.config.mts:49`).
- Complexity: `pnpm lint` finishes with no error. The MVP mock's API-08 handler keeps its recorded baseline disable (`resources.ts` "MVP baseline P2-T8 (16)"), not new.
- SM-03 (SDD 5.8): all 16 cells are tested twice from one table, in the rules and through HTTP with "nothing written" on every refusal. BR-29 (cancel only while planned) and the read-only returned and cancelled states are cells of that table.
- FR-79 time rules and the recorded deviation (return not in the future): every boundary at ±1 s on the fixed clock, both in unit and API tests; the precondition is checked before the time rules (`trips-update.e2e-spec.ts:306-309`).
- FR-84 gap: the SRS acceptance example (8 h 00 → 8 h 45 = +45 min, +9.4 %), an early return (−10 min, −2.6 %), rounding at 29 s and 30 s with no −0, the corrected departure used for the gap, a cancelled trip with no gap, % computed when read in API-P3.
- BR-30 and SDD 5.10.3 locking: refusal after lock (409 ERR-VAL-04, nothing written, shape errors still 400 first), the database trigger on raw SQL and on the repository, the 23514 mapping only when the database confirms the lock (and a plain 23514 stays a 500), the per-day advisory lock serialising two saves with both changes kept, other days not waiting, every seeded locked day giving 409.
- NFR-26 one transaction: a refused last stock row leaves no version and no row (`resources-save.e2e-spec.ts:385-420`).
- WARN-RES-01 (FR-07): warns once per available tanker with its latest open trip, never blocks, ignores unavailable tankers and trips of later days.
- Access control (FR-04, SDD 6.1.1): each new endpoint has its role cases (dispatcher, manager, admin, no session, no CSRF), and the route-scan security matrix from Phase 3 still passes with the new routes.
- Test quality: in the samples read, test names match their assertions (for example the concurrency test proves both requests wait on the 03 Nov key before releasing it; the race test proves both wait on the row lock). Apart from QA-P4-02, no test found that does not test what its name says.
- Mock parity: one shared case table runs against the MSW mock and the real API (status, code, field and, where given, message), so the MVP screens keep matching the backend for API-06/07/08/P3.
- Planned, not defects: BVA on the engines and MAPE (P5/P6); the FR-11/FR-12 "resources changed" flag on plans (backlog, Phase 6); Playwright on the real backend; k6, full ZAP scan and Lighthouse CI (Phase 8).
- Duplication: measured by tidy, not repeated.
