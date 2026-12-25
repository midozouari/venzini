# Code quality – Phase 6

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| tidy | 6 | 25 Dec 2026 | bee7777 |

| Metric | Value |
| ------ | ----- |
| Highest complexity | 10, at the limit of 10: `Construction.search` (`apps/api/src/routing/engine/construction.ts:184`). Five more new production functions are also at 10: `missingResources` (`preflight.ts:62`) and, in `plan-validator.ts`, the stop callback of `checkTimes` (:228), `checkComplete` (:469), `checkFallbacks` (:488) and `checkRouteCosts` (:551). Known "MVP baseline P2-T8" exceptions: 35 |
| Duplication % | 1.19% (494 of 41,486 lines, 49 clones) over the changed folders of `apps/api/src`, `apps/api/test`, `packages/contracts/src`, `packages/sample-data/src` and `apps/web/src/mocks`. `apps/api/src/routing` alone: 0.67% (48 of 7,146 lines, 6 clones, all in spec files) |
| Findings | 17 (2 Medium, 15 Low) |

Scope: `git diff 9ffc67e...bee7777`. Generated files, fixtures and the prompt log were not reviewed for style. Names and structure were checked against the text copy of the SDD (`build/pdf-text/sdd.txt`: module table, lines 676–715; Appendix B, lines 4500–4539). `pnpm lint` and `pnpm typecheck` pass.

## Findings

### CQ-P6-01 – The planner and cost bindings in the modules are not the ones that make a plan

- **Severity:** Medium
- **Where:** `apps/api/src/routing/routing.module.ts:30`, `apps/api/src/routing/plan-worker.ts:13`, `apps/api/src/routing/routing.tokens.ts:2-3`, `apps/api/src/cost/cost.tokens.ts:2-3`
- **Evidence:** no class injects `ROUTE_PLANNER`: outside the module and its spec the token is only named in comments. `COST_CALCULATOR` is injected only to build that unused provider. Real plans come from the worker, which chooses its own classes: `plannerFactory(new Alg05CostCalculator()).solve(...)`. The token files still say "the planner or the validator is swapped in RoutingModule alone" and "the cost model is swapped in CostModule alone".
- **Why it matters:** since P6-T6 these sentences are untrue. Someone who swaps the planner or the cost model in the module changes no plan, and `routing.module.spec.ts` stays green because it checks the unused binding.
- **Suggested fix:** make `plan-engine.ts` the one place that chooses both classes (for example `createPlanner()` without a parameter), used by the worker. Remove the `ROUTE_PLANNER` provider and token, or keep them with a comment that says the worker does not use them. Correct the comments of both token files, `routing.module.ts` and `route-planner.ts:2-3`. Keep `PLAN_VALIDATOR`: `PlanService` injects it.
- **When:** now. It is small, it was caused by this phase, and Phase 7 builds on these bindings.

### CQ-P6-02 – `plan-validator.ts` has 615 lines, and two of its checks are hard to follow

- **Severity:** Medium
- **Where:** `apps/api/src/routing/engine/plan-validator.ts:204` (`checkTimes`), `:357` (`checkClosest`), `:345` (`urgency`)
- **Evidence:** `checkTimes` has 63 lines and does three jobs: segments and km (BR-25), arrivals and windows of each stop (FR-78, BR-07), and the return time. Its stop callback alone has complexity 10 and changes three outer variables (`clock`, `at`, `spent`). `checkClosest` nests loops and conditions (SonarCloud: cognitive complexity 17, limit 15). `urgency` computes `ha - hb` with `Infinity` for "no stockout"; for two such fuels this is `NaN`, and the comparison is right only because `NaN ||` falls through to the next key.
- **Why it matters:** this is the fail-safe check of every plan (ERR-SYS-02), so it must be easy to check by reading.
- **Suggested fix:** split `checkTimes` into `checkSegments`, `checkStopTimes` and `checkReturn`; take the "more urgent fuel still in stock" and "closer warehouse still has it" loops out of `checkClosest`; compare the hours in `urgency` explicitly. Later, split the file by subject (for example loads, times, stock and allocation, costs) in a `validator/` folder. The new files must stay under the same import rule: only `routing-types`.
- **When:** the functions now (no change of behaviour); the file split later, at the start of Phase 7, when the validator also checks edited plans.

### CQ-P6-03 – `local-search.ts` has 534 lines and hides its state in one number

- **Severity:** Low
- **Where:** `apps/api/src/routing/engine/local-search.ts:313`, `:389-397`, `:434-463`
- **Evidence:** the file holds the list of moves (lines 49–216), the evaluation of a move, the budget, `WarehouseSearch` (lines 305–481) and the loop over the warehouses. In `WarehouseSearch`, `shakes: number | null` has three meanings: `null` = normal search, above 0 = random moves left, 0 = rebuild next. It is read or written in `restart`, `pass`, `cost`, `endShake`, `move` and `run`.
- **Why it matters:** the reader must remember the meaning of `null` and 0 in six places; a small change can break the order of the phases.
- **Suggested fix:** move the moves (`Move`, `movesOf`, `changesOf`) to `moves.ts`, and replace `shakes` by a named state, for example `{ phase: 'search' } | { phase: 'shake', left } | { phase: 'rebuild' }`.
- **When:** later (P8-T9 engine clean-up). The results of TC-AI-03b depend on the exact order of the random draws, so it needs its own step with the evaluation run again.

### CQ-P6-04 – "Day 1 of the forecasts" is worked out in two services

- **Severity:** Low
- **Where:** `apps/api/src/routing/plan.service.ts:44`, `:135-137`; `apps/api/src/risk/risk.service.ts:14-18`, `:47`
- **Evidence:** `PlanService.firstDay` is `addDays((await latestSalesDate()) ?? localDate(now), 1)`; `RiskService.network` has `nextDay(latest ?? localDate(now))`, with an identical `localDate`. Three routing files also import `addDays` from inside the forecast engine (`forecast/engine/stat/days`): `plan.service.ts:15`, `planning-input.repository.ts:8`, `planning-problem.ts:19`.
- **Why it matters:** API-09 opens on this day and API-11 accepts plans from this day. If one copy changes, the two disagree. Backlog item CQ-P5-03 (three helpers that add days) now has more users.
- **Suggested fix:** put `addDays`, `localDate` and one `firstForecastDay(latestSalesDate, now)` in `apps/api/src/data/dates.ts`, and use them in both services.
- **When:** later, with CQ-P5-03: same files and same helper. Add the second rule to that backlog item.

### CQ-P6-05 – The rounding of shown costs is written twice in production code

- **Severity:** Low
- **Where:** `apps/api/src/routing/plan-view.ts:53-63`, `apps/api/src/cost/engine/cost-calculator.ts:74-97`
- **Evidence:** `centsOf` in the view repeats the rounding of `fromMilli` (`divideHalfEven(BigInt(milli), 10n)`), and `shownTotal` repeats the rule of `planCost` ("the shown total is the sum of the shown route costs"). The third copy, in the validator, is deliberate.
- **Why it matters:** AC-16 is a rule of MOD-COST. A change in the calculator alone would make the planner show other cents than the calculator.
- **Suggested fix:** export a `costFromStored(usd)` from the cost module and let the view use it with `planCost`; keep the special case of a plan without routes in the view.
- **When:** later, in Phase 7: `compare()` (Eq. 28 and 29) will need a `Cost` made from a stored plan, so the helper gets its second user there.

### CQ-P6-06 – Two very long functions between the database and the engine

- **Severity:** Low
- **Where:** `apps/api/src/routing/planning-problem.ts:149` (`planningProblem`, 96 lines of code), `apps/api/src/routing/plan-rows.ts:61` (`planRows`, 90 lines of code)
- **Evidence:** `planningProblem` builds five lookups, runs ALG-03, ranks the stations for the delivery day, builds the problem and builds the shown risks. `planRows` defines three inner functions (`deliveredForecasts`, `stopRow`, `routeRow`) that depend on the lookups around them. Their complexity is low, so the lint gate does not see them.
- **Why it matters:** the subtle rule of a later delivery day (hours of the day against hours shown) sits in the middle of `planningProblem`.
- **Suggested fix:** take out `rankForDay(...)`, `routingStation(...)` and `shownRisks(...)`; in `planRows`, pass one context object to top-level `stopRow` and `routeRow`.
- **When:** later, in Phase 7, whose replans need parts of both functions.

### CQ-P6-07 – Comments that no longer match the code

- **Severity:** Low
- **Where:** see the list
- **Evidence:**
  - `apps/api/src/routing/engine/route-planner.ts:3-4`: "and, later, in a worker thread"; `routing-types.ts:2-3`: "unchanged later". The worker exists since P6-T6.
  - `apps/api/src/routing/engine/routing-types.ts:80`: the formula names `perThousandL`; the field is `unloadingMinPer1000L`.
  - `apps/api/src/risk/engine/risk-scorer.ts:7`: "Phase 6 adds warehouse stock allocation (Eq. 18–19)". It was built in `routing/engine/allocation.ts`, not there. Line 38: "Always false in Phase 5; Phase 6 sets it" is now history.
  - `apps/api/src/core/prisma/day-lock.ts:2`: "resources save now; plan generation and the decision later". Plan generation uses the lock now.
  - Broken or over-long wrapping: `routing.module.ts:22-23`, `insertion-local-search-planner.ts:3` (131 characters), `routing-types.ts:156` (138), `forecast.service.ts:227`, `apps/web/src/mocks/parity.test.ts` (header).
- **Why it matters:** the comments of this module are its main guide; a wrong one sends the reader to the wrong file.
- **Suggested fix:** correct the sentences and wrap the lines again.
- **When:** now (comments only, no risk).

### CQ-P6-08 – Code added in the phase that production never uses

- **Severity:** Low
- **Where:** `apps/api/src/routing/engine/objective.ts:101`, `apps/api/src/forecast/forecast.service.ts:49`, `:256`, `apps/api/src/routing/plan-rows.ts:14`, `apps/api/src/routing/engine/routing-types.ts:194`
- **Evidence:** `PlanObjective.ofPlan` is called only by `objective.spec.ts`. `TankForecast.modelVersion` is filled but never read: `PlanService` takes the version from the engine (`plan.service.ts:172`). `StoredCompartment` is exported but used only in its own file. `RoutingResult.costFlag` is read only by the validator and the tests: the note the user sees is worked out again in `notesOf` (`plan-rows.ts:195-200`).
- **Why it matters:** each looks like something the product relies on. For `costFlag`, the checked value is not the shown one.
- **Suggested fix:** remove `modelVersion` from `TankForecast` and the `export` of `StoredCompartment`; move `ofPlan` to the test kit. For `costFlag`, either let the engine list what is missing and use that list in `notesOf`, or say in the comment that it exists for the validator.
- **When:** now for the first three (small); `costFlag` later, with CQ-P6-05.

### CQ-P6-09 – Lookup keys written by hand next to a helper

- **Severity:** Low
- **Where:** `apps/api/src/routing/plan.service.ts:151`, `:157`; `apps/api/src/routing/planning-problem.ts:168`, `:178`, `:195`
- **Evidence:** `plan.service.ts` builds the station and fuel key by hand twice, although `planning-problem.ts` and `plan-rows.ts` use `tankKey` for the same key. `planning-problem.ts` looks up the distance from the serving warehouse twice with the same expression.
- **Why it matters:** two ways to build one key invite a mismatch, which would give a silent "not found".
- **Suggested fix:** use `tankKey` in `plan.service.ts`; add one local `servingKm(station)` in `planning-problem.ts`.
- **When:** now (a few lines).

### CQ-P6-10 – The planner filters "requested litres above 0" although its input promises it

- **Severity:** Low
- **Where:** `apps/api/src/routing/engine/routing-types.ts:16`; `allocation.ts:194`, `local-search.ts:282`, `objective.ts:54` and `:92`, `placement.ts:75`, `preflight.ts:50`
- **Evidence:** the type says "only fuels with requestedL > 0 are given", and `planning-problem.ts:215` filters them. Five planner files filter again, in six places.
- **Why it matters:** the reader cannot tell which side is responsible, and a seventh place can forget it.
- **Suggested fix:** filter once in the `Network` constructor and drop the six filters. The validator keeps its own.
- **When:** later (P8-T9 engine clean-up): it touches five engine files for no change in behaviour.

### CQ-P6-11 – The mock's day range has its own number, and its complexity exception grew

- **Severity:** Low
- **Where:** `apps/web/src/mocks/handlers/plans.ts:97`, and the API-11 handler of the same file
- **Evidence:** `Date.parse(DEMO_DAY) + 6 * 86_400_000`; the API uses `FORECAST_DAYS - 1` from the contracts (`planning-problem.ts:72`). The lint exception of the handler went from "MVP baseline P2-T8 (15)" to "(15), day range P6-T5 (16)".
- **Why it matters:** the two ranges can drift apart. The exceptions were accepted for the MVP code as it was, not as room for new conditions.
- **Suggested fix:** use `FORECAST_DAYS - 1`; move the refusals of the handler into one `refusal(day)` function, so the exception shrinks instead of growing.
- **When:** the constant now (one line); the handler later, when the mock is aligned with the API (Phase 8).

### CQ-P6-12 – Names that mean two things in the routing module

- **Severity:** Low
- **Where:** `apps/api/src/routing/engine/local-search.ts:49`, `:169`; `construction.ts:61`; `plan-validator.ts:59`; `network.ts:37`; `apps/api/src/testing/`
- **Evidence:** a trip is `0 | 1` in the local search (`Trip`) and `1 | 2` in the construction and the result (`tripNo`). `pair(...)` builds a two-item list, while `t.pair` is the tanker and its driver. The validator's lookup class is called `View`, next to `plan-view.ts`, which is something else. The engine class `Network` has the name of the API-09 contract. Three test kits have almost the same name: `plan-kit.ts`, `planning-kit.ts`, `routing-kit.ts`.
- **Why it matters:** two trip numberings invite an off-by-one error: the value 1 is valid in both and means a different trip.
- **Suggested fix:** rename `Trip` to `TripIndex`, `pair()` to `inTripOrder()`, `View` to `Lookups`, `Network` to `RoutingNetwork`, and the kits after what they build (`plan-state-kit`, `planning-inputs-kit`, `routing-problem-kit`).
- **When:** later, together with the file splits of CQ-P6-02 and CQ-P6-03, so each file changes once.

### CQ-P6-13 – The 11 SonarCloud remarks: fix 8, leave 3

- **Severity:** Low
- **Where:** backlog lines 201–209. The lines below were found by matching each rule with the code; the SonarCloud page itself was not opened.
- **Evidence and judgement:**

  | Rule | Place | Decision | Reason |
  | ---- | ----- | -------- | ------ |
  | S4043 (3) | `allocation.ts:189`, `plan-validator.ts:285`, `preflight.ts:42` | Fix | `toSorted` is available (target ES2023). The lists are local, so there is no bug today, but the change is safe and clearer. |
  | S4624 (1) | `compartments.ts:62` | Fix | Build the fuel part in its own constant first. |
  | S3776 (1) | `checkClosest`, `plan-validator.ts:357` | Fix | Same work as CQ-P6-02. |
  | S6582 (1) | `plan-validator.ts:135` | Fix | `station?.fuels.find(...)` says the same. |
  | S7765 (2) | `plan-validator.ts:574`, `cost-calculator.ts:92` | Fix | `.includes(null)` is shorter and equal. |
  | S5906 (1) | `routing.module.spec.ts:26` | Leave | The test counts the parameters of a function; `toHaveLength` would read as a list. It disappears if CQ-P6-01 removes the parameter. |
  | S7758 (1) | `random.ts:9` | Leave | `codePointAt` gives other numbers for characters outside the basic plane, so the hash function would change. The pinned sample data depends on it. |
  | S7773 (1) | `random.ts:62` | Leave | `Number.parseInt` is the same function, so the hash would not change, but nothing is gained in a file whose header says every line counts. |

- **Why it matters:** open remarks that nobody decided hide new ones.
- **Suggested fix:** the 8 fixes in one commit; mark the 3 others as accepted in SonarCloud with these reasons.
- **When:** now.

### CQ-P6-14 – The NUL character is handled in one service only; put the check at the path parameter

- **Severity:** Low
- **Where:** `apps/api/src/routing/plan.service.ts:120-121`; still open at `apps/api/src/admin/stations.controller.ts:78` and `apps/api/src/resources/trips.controller.ts:57` (backlog line 288)
- **Evidence:** `byId` has its own `planId.includes('\0')`. The two older routes pass `@Param` unchecked. `user.service.ts:26` already has an ID schema for users (`UserId = z.guid()`), and the `:day` paths are validated by a schema.
- **Why it matters:** the check depends on each service remembering it. Phase 7 adds more routes with IDs in the path.
- **Suggested fix:** one parameter decorator in `apps/api/src/core/validation/`, next to `zod-query.ts`, for example `@IdParam('id')`: a pipe that throws `ERR-API-01` (404) when the value holds a NUL character. Use it in the plans, stations and trips controllers and remove the check from `PlanService`. A pipe is better than a middleware: it runs after the guards, so 401 and 403 still come first. It is better than the exception filter, which would have to guess from a database error. It can be the `ZodParam` that backlog item CQ-P4-03 suggests.
- **When:** now: small, and before Phase 7 copies the check again.

### CQ-P6-15 – The engine versions are written far from the engines

- **Severity:** Low
- **Where:** `apps/api/src/routing/plan.service.ts:41`
- **Evidence:** `ENGINE_VERSIONS = { risk: 'alg03-1.0.0', routing: 'alg04-1.0.0', cost: 'alg05-1.0.0' }` sits in the service, while the forecast version comes from its engine (`this.forecastEngine.modelVersion`).
- **Why it matters:** `plan.model_versions` tells how a plan was made. Someone who changes the search or the cost rule does not see that a version must change too.
- **Suggested fix:** export each version constant from its engine file and import the three in the service.
- **When:** now (three constants), before the engines change in Phase 7.

### CQ-P6-16 – `VenziniError` now takes five arguments in a row

- **Severity:** Low
- **Where:** `apps/api/src/core/errors/venzini-error.ts`, `apps/api/src/routing/plan.service.ts:66`
- **Evidence:** `new VenziniError('ERR-VAL-04', params, undefined, undefined, 'partly_decided')`. The mock's `fail(code, params, { field, details, variant })` takes the same facts by name.
- **Why it matters:** two empty places in a row are easy to get wrong.
- **Suggested fix:** give the constructor the same third argument as `fail`: `{ field, details, variant }`.
- **When:** later, at the first Phase 7 task that needs a second variant: it changes every call that passes a field.

### CQ-P6-17 – New tests call `.sort()` without a compare function

- **Severity:** Low
- **Where:** `apps/api/src/routing/engine/allocation.spec.ts:175`, `apps/api/src/routing/engine/plan-validator.spec.ts:326` (twice), `apps/api/test/api/plans-generate.e2e-spec.ts:319` (twice)
- **Evidence:** `expect(delivered(r).sort()).toEqual([...])`, `expect([...after].sort()).toEqual([...before].sort())`.
- **Why it matters:** CLAUDE.md says "Always give `.sort()` a compare function" (SonarCloud S2871). The results are right, because these are lists of plain text. Older files have the same calls, two of them in production code (`apps/api/src/data/engine/select-matrix.ts:16` and `:42`).
- **Suggested fix:** add `(a, b) => a.localeCompare(b)` in the new tests. Say in CLAUDE.md whether the rule covers tests, and leave the older files for the Phase 8 clean-up.
- **When:** now for the three new files.

## Checked and found fine

- **Planner against validator:** the validator repeats the distances, warehouse order, pairing, unloading time, urgency, compartment sharing, half-even rounding and depot constants (`plan-validator.ts:47-56`, `:106`, `:232`, `:269`, `:345`, `:378`, `:525`). This is deliberate and must stay: its header says so, and it imports only `routing-types`. Merging the copies would make the check worthless.
- **Construction against local search:** no copied rules. Both use `Construction.check` and the same insertion code in `placement.ts`.
- **Planner against view:** the view recalculates no plan value except the shown cents (CQ-P6-05); it reads stored rows.
- **`UnservedCause` and `MissingForPlan`** (`plan-reasons.ts:7`, `:71`) repeat the engine's types (jscpd: 14 lines). Deliberate: Explanation imports nothing from Routing, and the compiler checks the match where Routing calls it.
- **Duplication in tests:** the six clones in `routing/` are small builders in spec files (5 to 15 lines). The largest clones of the wide scan (20 lines or more) are in the set-up of older test files, except the import list shared by `forecast-explanations.ts` and its seed test.
- **Shared code done well:** `riskInputs` replaced a copy in `RiskService`; `dataUnavailableReason` and `highRiskReason` have one version, used by API-09 and the plan; the random generator moved to the contracts without a second copy.
- **Names and folders:** `RoutePlanner`, `InsertionLocalSearchPlanner`, `TimeEstimator`, `PlanValidator`, `PlanService`, `CostCalculator`, `routeCost`, `planCost` and `solve` match the SDD module table; `routing/engine`, `cost/engine` and `explanation/` match Appendix B, with worker and validator inside `routing/`.
- **Unused on purpose:** `CostCalculator.compare` (Eq. 28 and 29) has no caller yet; Phase 7 needs it. `withoutChecks` and `withoutMoves` are marked "TESTS ONLY", and the planner that production builds never gets them.
- **Conventions:** every new `.sort()` in production code has a compare function; the new engine files are covered by `engine-purity.spec.ts`; no raw colour or banned API in the changed web files.
- **Other files over 300 lines:** `forecast-explanations.ts` (319) is a list of small sentence functions, moved in P6-T0. The long spec files (`local-search.spec.ts` 579, `plan-validator.spec.ts` 336, `insertion-local-search-planner.spec.ts` 335) were not reviewed line by line.
