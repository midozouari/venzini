# Phase review – Phase 6

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| captain-drop | 6 | 25 Dec 2026 | bee7777 |

| Metric | Value |
| ------ | ----- |
| Blockers | 0 |
| Total findings | 26 (after duplicates removed; 27 reported) |
| Verdict | **Ready to merge** |

## Summary

All three reviews are present (firewall `security.md`, nitpick `stqa.md`, tidy `code-quality.md`), all on
`bee7777`. No review reports a High finding, and none was raised to blocker. Every measured gate passes and
no secret was found. Four findings are "should fix", and all four are best done before the merge: no
automated test starts the compiled worker (QA-P6-01), no test through the planner protects the exchange move
(QA-P6-02), the module bindings are not the ones that make a plan (CQ-P6-01), and two checks of the plan
validator are hard to follow (CQ-P6-02). The other 22 are nice to have: 12 are small enough to fix now and
10 can wait. "Fix now" is a recommendation; only a blocker would stop the merge.

## Blockers

None.

## Should fix

| Rank | Original ID(s) | Title | File:line | Suggested fix | When and why |
| ---- | -------------- | ----- | --------- | ------------- | ------------ |
| 1 | QA-P6-01 | No automated test starts the worker the way production does | `apps/api/src/routing/plan-worker-starter.ts:11` | After the API build in CI, load the compiled `PlanWorkerStarter` and `PlanSolver` from `dist` and solve one small problem. | **Now.** Every plan depends on this line, and the check is small. |
| 2 | QA-P6-02 | No test protects what the exchange move brought | `apps/api/test/ai/tc-ai-03-constraints.spec.ts:46`, `apps/api/test/ai/small-instances.ts:26` | Test known instances 10, 14 and 17 through the planner with the same 5% limit. Add minimum values to TC-AI-03. Leave the 10 gated instances unchanged. Add the "no station left out" limit to `docs/ai-evaluation.md`. | **Now.** The helpers exist, and Phase 7 builds on this planner. |
| 3 | CQ-P6-01 | The planner and cost bindings in the modules are not the ones that make a plan | `apps/api/src/routing/routing.module.ts:30`, `apps/api/src/routing/plan-worker.ts:13`, `apps/api/src/routing/routing.tokens.ts:2-3`, `apps/api/src/cost/cost.tokens.ts:2-3` | Make `plan-engine.ts` the one place that chooses both classes. Remove `ROUTE_PLANNER`, or say that the worker does not use it. Correct the comments. Keep `PLAN_VALIDATOR`. | **Now.** Small, caused by this phase, and Phase 7 builds on it. |
| 4 | CQ-P6-02 | `plan-validator.ts` has 615 lines, and two of its checks are hard to follow | `apps/api/src/routing/engine/plan-validator.ts:204`, `:345`, `:357` | Split `checkTimes` and `checkClosest` into smaller functions, and compare the hours in `urgency` explicitly. Later, split the file by subject. | **Now** for the functions, after the tests of QA-P6-06 are added. **Later** (start of Phase 7) for the file split, when the validator also checks edited plans. |

## Nice to have

| Rank | Original ID(s) | Title | File:line | Suggested fix | When and why |
| ---- | -------------- | ----- | --------- | ------------- | ------------ |
| 1 | SEC-P6-01 = CQ-P6-14 | A NUL character in a path ID answers 500 on two routes, and is fixed route by route (known item) | `apps/api/src/routing/plan.service.ts:121`, `apps/api/src/resources/trips.controller.ts:57`, `apps/api/src/admin/stations.controller.ts:78` | One parameter decorator in `apps/api/src/core/validation/` that answers 404 ERR-API-01; remove the check in `PlanService`. Test `%00` on every route with an ID. Test the login field too, and fix it if the fault is confirmed. | **Now.** Small, and Phase 7 adds more routes with an ID. |
| 2 | SEC-P6-02 | A badly encoded path ID (`%FF`) answers 500 before the session check | `apps/api/src/core/errors/exception.filter.ts:69` | Map a 400 `HttpException` caused by a `URIError` to 404 ERR-API-01. Add raw `%FF` to the attack tests, with and without a session. | **Now**, with rank 1. Write the test first: the fault was found by reading. |
| 3 | QA-P6-06 | Some safety checks of the validator have no test | `apps/api/src/routing/engine/plan-validator.ts:173`, `:207`, `:483`; `apps/api/src/routing/planning-input.repository.ts:20` | Add three rows to the table of `plan-validator.spec.ts`, and one test for the missing parameter. | **Now** for the three rows, before CQ-P6-02. **Later** for the parameter: the seed always has it, and the result is a safe 500. |
| 4 | QA-P6-03 | The "stopped early" check uses an old number and cannot fail | `apps/api/test/ai/worker-same-plan.spec.ts:40` | Compare with the evaluations of the direct SC-01 run in the same file. | **Now.** One line. |
| 5 | QA-P6-04 | The queue test counts too late | `apps/api/test/api/plans-races.e2e-spec.ts:118` | Set the counter before the second request, and wait until that request is in the queue instead of 300 ms. | **Now.** A few lines. |
| 6 | CQ-P6-13 | The 11 SonarCloud remarks: fix 8, accept 3 (known item) | `allocation.ts:189`, `plan-validator.ts:135`, `:285`, `:357`, `:574`, `preflight.ts:42`, `compartments.ts:62` (all in `apps/api/src/routing/engine/`), `apps/api/src/cost/engine/cost-calculator.ts:92` | Fix these 8. Mark S5906 (`routing.module.spec.ts:26`), S7758 and S7773 (`packages/contracts/src/random.ts:9`, `:62`) as accepted in SonarCloud, with the reason. | **Now.** See "Points settled". |
| 7 | CQ-P6-07 | Comments that no longer match the code | `apps/api/src/routing/engine/route-planner.ts:3-4`, `apps/api/src/routing/engine/routing-types.ts:2-3`, `:80`, `apps/api/src/risk/engine/risk-scorer.ts:7`, `:38`, `apps/api/src/core/prisma/day-lock.ts:2`, and the wrapping list in `code-quality.md` | Correct the sentences and wrap the long lines. | **Now.** Comments only, no risk. |
| 8 | CQ-P6-17 | New tests call `.sort()` without a compare function | `apps/api/src/routing/engine/allocation.spec.ts:175`, `apps/api/src/routing/engine/plan-validator.spec.ts:326`, `apps/api/test/api/plans-generate.e2e-spec.ts:319` | Add `(a, b) => a.localeCompare(b)`. Say in CLAUDE.md whether the rule covers tests. | **Now** for the three new files. **Later** (Phase 8) for the older ones. |
| 9 | CQ-P6-09 | Lookup keys written by hand next to a helper | `apps/api/src/routing/plan.service.ts:151`, `:157`; `apps/api/src/routing/planning-problem.ts:168`, `:178`, `:195` | Use `tankKey`, and add one local `servingKm(station)`. | **Now.** A few lines. |
| 10 | CQ-P6-15 | The engine versions are written far from the engines | `apps/api/src/routing/plan.service.ts:41` | Export each version from its engine file. | **Now.** Three constants, before the engines change in Phase 7. |
| 11 | CQ-P6-08 | Code added in the phase that production never uses | `apps/api/src/routing/engine/objective.ts:101`, `apps/api/src/forecast/forecast.service.ts:49`, `:256`, `apps/api/src/routing/plan-rows.ts:14`, `apps/api/src/routing/engine/routing-types.ts:194` | Move `ofPlan` to the test kit, remove `TankForecast.modelVersion` and the `export` of `StoredCompartment`. Use `costFlag` in `notesOf`, or say it exists for the validator. | **Now** for the first three. **Later** for `costFlag`, with CQ-P6-05. |
| 12 | CQ-P6-11 | The mock's day range has its own number, and its complexity exception grew | `apps/web/src/mocks/handlers/plans.ts:97` | Use `FORECAST_DAYS - 1`, and move the refusals into one function. | **Now** for the constant (one line). **Later** (Phase 8) for the handler, when the mock is aligned with the API. |
| 13 | SEC-P6-03 | The plan queue has no length limit, and only the calculation has a time limit | `apps/api/src/routing/plan-queue.ts:14`, `apps/api/src/routing/plan.service.ts:115` | One generation per user at a time, a small total limit, and a query timeout on the database pool. | **Later** (Phase 8). The normal wait is short, and the user must choose an error code the SDD does not define. Check it again when Phase 7 adds replans. |
| 14 | SEC-P6-04 | The routing worker has no memory limit of its own | `apps/api/src/routing/plan-worker-starter.ts:11` | Set `resourceLimits`, with a test and a value measured on 100 stations. | **Later** (Phase 8, final container sizes). At most 192 MB of 512 MB was measured. |
| 15 | QA-P6-05 | "Replaced meanwhile" never uses another plan | `apps/api/test/api/plans-races.e2e-spec.ts:94`, `apps/api/src/routing/plan.service.ts:70`, `:205` | Add a case with a second plan of version 1, and a case with only the resources locked. | **Later** (Phase 7). The queue makes the case impossible today, and the Phase 7 endpoints will create it without SQL. |
| 16 | CQ-P6-04 | "Day 1 of the forecasts" is worked out in two services | `apps/api/src/routing/plan.service.ts:44`, `:135-137`; `apps/api/src/risk/risk.service.ts:14-18`, `:47` | One `firstForecastDay`, with `addDays` and `localDate`, in `apps/api/src/data/dates.ts`. | **Later**, with CQ-P5-03: same files and same helper. |
| 17 | CQ-P6-05 | The rounding of shown costs is written twice in production code | `apps/api/src/routing/plan-view.ts:53-63`, `apps/api/src/cost/engine/cost-calculator.ts:74-97` | Export `costFromStored(usd)` from the cost module and use it with `planCost`. | **Later** (Phase 7). `compare()` will be its second user. |
| 18 | CQ-P6-06 | Two very long functions between the database and the engine | `apps/api/src/routing/planning-problem.ts:149`, `apps/api/src/routing/plan-rows.ts:61` | Take out `rankForDay`, `routingStation`, `shownRisks`, `stopRow` and `routeRow`. | **Later** (Phase 7). The replans need parts of both functions. |
| 19 | CQ-P6-03 | `local-search.ts` has 534 lines and hides its state in one number | `apps/api/src/routing/engine/local-search.ts:313`, `:389-397`, `:434-463` | Move the moves to `moves.ts`, and replace `shakes` by a named state. | **Later** (P8-T9). The order of the random draws must not change, so it needs its own evaluation run. |
| 20 | CQ-P6-10 | The planner filters "requested litres above 0" although its input promises it | `apps/api/src/routing/engine/routing-types.ts:16`; `allocation.ts:194`, `local-search.ts:282`, `objective.ts:54`, `:92`, `placement.ts:75`, `preflight.ts:50` | Filter once in the `Network` constructor. The validator keeps its own filter. | **Later** (P8-T9). Five engine files for no change in behaviour. |
| 21 | CQ-P6-12 | Names that mean two things in the routing module | `apps/api/src/routing/engine/local-search.ts:49`, `:169`; `construction.ts:61`; `plan-validator.ts:59`; `network.ts:37`; `apps/api/src/testing/` | Rename `Trip`, `pair()`, `View`, `Network` and the three test kits. | **Later**, with the file splits of CQ-P6-02 and CQ-P6-03, so each file changes once. |
| 22 | CQ-P6-16 | `VenziniError` takes five arguments in a row | `apps/api/src/core/errors/venzini-error.ts`, `apps/api/src/routing/plan.service.ts:66` | Take `{ field, details, variant }` as the third argument, like the mock's `fail`. | **Later** (Phase 7), at the first task that needs a second variant: it changes many calls. |

No finding was moved from its mapped level.

## Points settled

- **NUL character in path IDs:** counted once (rank 1 of "Nice to have"). All three reviews say Low and now.
  The two fixes differ: firewall wants to accept only 1 to 40 letters, digits or hyphens; tidy wants to refuse
  a NUL character only. Tidy's rule is enough for this fault and assumes nothing about the form of the IDs.
  SEC-P6-02 stays separate, because a decorator runs too late to catch `%FF`.
- **The 11 SonarCloud remarks:** tidy says now, nitpick says later. **Decision: fix 8 now, accept 3.** Both
  agree that behaviour does not change. The cited lines were read: they are small local edits, and the largest,
  `checkClosest`, is already part of CQ-P6-02. `plan-validator.ts` holds 4 of the 8 and changes now anyway.
  `random.ts` stays as it is, because the sample data depends on it. S5906 goes away if CQ-P6-01 removes the
  parameter.
- **QA-P6-01 is not a blocker.** The product works today according to the recorded checks: the real image made 5
  plans in a row (`docs/ai-evaluation.md:297`), and `perf:plans` runs the compiled worker file with an empty
  environment. The gap is that a later change could break it without a failing test. No such check was found in
  `ci.yml`.
- **QA-P6-02 is not a blocker.** The recorded results are good: 0 violations in 100 plans, and 20 of 20 known
  instances optimal. The gap is only about noticing a later loss. Without the move, instances 14 and 17 were at
  5.50% and 47.62%, both above the 5% limit, so these two tests would catch it. A minimum number of stations
  served would not: the count was 1,282 without the move and 1,281 with it. Instance 10 adds the case where a
  station must be left out.

## Gate numbers (as reported)

From nitpick (`stqa.md`):

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| Statements | ≥ 80% | 97.58% (3,589 / 3,678) | pass |
| Branches | ≥ 70% | 93.96% (1,791 / 1,906) | pass |
| Engine lines (`src/**/engine/**`) | ≥ 80% | threshold met; `routing/engine` 99.58%, lowest engine folder (`forecast/engine/stat`) 98.61% | pass |
| Routing module lines (`src/routing/**`, P6-T7) | ≥ 80% | threshold met; `src/routing` 97.49%, `routing/engine` 99.58% | pass |
| Complexity | ≤ 10 per function | `pnpm lint` clean | pass |
| Forecast MAPE, bias, band (TC-AI-01) | ≤ 15%, ≤ 5%, ≥ 75% | gated tests passed | pass |
| Duplication | < 3% | measured by tidy | – |

Test runs (nitpick): `pnpm test:cov` 117 files, 2,016 tests, all passed, none skipped (226 s). `pnpm test`:
all passed. Defects found: 6 (0 High, 2 Medium, 4 Low).

From tidy (`code-quality.md`):

| Metric | Value |
| ------ | ----- |
| Highest complexity | 10, at the limit of 10: `Construction.search` (`apps/api/src/routing/engine/construction.ts:184`). Five more new production functions are also at 10. Known "MVP baseline P2-T8" exceptions: 35 |
| Duplication % | 1.19% (494 of 41,486 lines, 49 clones) over the changed folders. `apps/api/src/routing` alone: 0.67% (48 of 7,146 lines, 6 clones, all in spec files) |
| Findings | 17 (2 Medium, 15 Low) |

From firewall (`security.md`): High 0 / Medium 0 / Low 4; secrets found 0.

## Duplicates merged

- **SEC-P6-01 = CQ-P6-14**: the NUL character in path IDs, same files and same problem. It is also a known item
  in `stqa.md`, where it has no ID.

Related but kept separate:

- CQ-P6-13 and CQ-P6-02 share one piece of work: the split of `checkClosest` (S3776).
- QA-P6-06 and CQ-P6-02 are about the same file: missing tests and structure.

## Not checked

- captain-drop has no shell: nothing was run, and the commit was not compared with the working tree.
- Not confirmed by a test (from the reviews): the `%FF` fault, the NUL character in the login field, and the
  claim that every gate would pass without the exchange move.
- Not run by any reviewer: the Docker image, the Playwright tests, `eval:routing`, `perf:*`, a load test of the
  queue, and a scan for vulnerable packages.
- The SonarCloud page was not opened: tidy matched the 11 remarks to lines from the backlog.
- nitpick did not open the SDD and SRS PDFs. tidy used a text copy of the SDD.
