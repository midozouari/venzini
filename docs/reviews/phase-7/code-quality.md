# Code quality – Phase 7

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| tidy | 7 | 27 Dec 2026 | 23f9e42 |

| Metric | Value |
| ------ | ----- |
| Highest complexity | Code under the lint limit: 10, at the limit of 10: `checkPlan` (`apps/api/src/routing/plan-write.ts:17`), new. Also at 10 in the routing module: `checkQuantity`, `checkFallbacks`, `checkRouteCosts`, `search`, `missingResources`. Under an exception: 43, the mock's API-13 handler (`apps/web/src/mocks/handlers/plans.ts:419`), whose comment says 40 (CQ-P7-02). Known "MVP baseline P2-T8" exceptions: 35 |
| Duplication % | 1.07% (632 of 58,833 lines, 66 clones) over the changed folders of `apps/api/src`, `apps/api/test`, `packages/contracts/src`, `packages/sample-data/src`, `apps/web/src/mocks` and `apps/web/src/features/planner`. `decision`, `edit`, `routing`, `explanation` and `cost` of `apps/api/src` alone: 0.49% (72 of 14,775 lines, 9 clones) |
| Findings | 14 (3 Medium, 11 Low) |

Scope: `git diff 167e143...23f9e42`. Generated files, fixtures and the prompt log were not reviewed for style. Names were checked against the text copy of the SDD (`build/pdf-text/sdd.txt`, module table, lines 676–741). `pnpm lint` and `pnpm typecheck` pass. Test files were checked for size, clones and conventions, not read line by line.

## Findings

### CQ-P7-01 – The reset dialog promises something the phase changed

- **Severity:** Medium
- **Where:** `apps/web/src/features/planner/ImpactBar.tsx:214`
- **Evidence:** the dialog says "Decisions already made are kept." Since this phase a reset keeps an approval only when tanker, litres and arrival are the same: `keepApprovals(storedRows(plan), storedRows(optimal))` (`apps/api/src/edit/edit.service.ts:226`), and the mock does the same (`apps/web/src/mocks/handlers/plans.ts:432`). The deviation is recorded (P7-T1, SM-02 and D-23), the sentence was not changed, and the backlog has no item for it.
- **Why it matters:** a manager who resets can find approved deliveries pending again after being told the opposite (FR-71). The phase already changed this file.
- **Suggested fix:** for example "Approvals are kept only for deliveries whose tanker, litres and arrival do not change." Do it now, or add it to the Phase 8 list next to `no_longer_served`.

### CQ-P7-02 – Two complexity exceptions grew, and their numbers are no longer true

- **Severity:** Medium
- **Where:** `apps/web/src/mocks/handlers/plans.ts:418`, `apps/web/src/features/planner/ImpactBar.tsx:28`
- **Evidence:** measured with `npx eslint --no-inline-config`: the API-13 handler is at 43 and its comment says "(40)"; `ImpactBar` is at 12 and its comment says "(11)". In the handler, the reset, reorder, move and quantity edits are one function of about 190 lines, which gained the "set to 0" rows and the "nothing left to decide" refusal. The other way round, `logDecision` (:232, comment 20) is now at 18 and the API-15 handler (:616, comment 19) at 13.
- **Why it matters:** the exceptions cover the MVP code as it was (same remark as CQ-P6-11). `eslint-disable` hides any growth, so the number in the comment is the only control.
- **Suggested fix:** split the handler into `resetEdit`, `reorderEdit`, `moveEdit` and `quantityEdit`, each returning a response; move the cost lines of `ImpactBar` to a small `CostComparison` component. Correct the four numbers.

### CQ-P7-03 – Re-plan callers get their results out of callbacks through outer variables

- **Severity:** Medium
- **Where:** `apps/api/src/routing/replan.service.ts:15-34`, `apps/api/src/edit/edit.service.ts:88-124`, `apps/api/src/decision/decision.service.ts:195-234`
- **Evidence:** `replan()` returns only the new plan ID, so callers fill variables from inside the callbacks and read them later with `!`: `let editId`, `let stationId` (then `editId!`, `stationId!`) and `let answer` (then `...answer!`). `constraints` is called twice, before the queue and at its turn, so the quantity edit needs `editId ??= await this.edits.nextId(tx)` to avoid taking two IDs. This side effect sits in a function whose name says it only gives constraints.
- **Why it matters:** the order "constraints twice, then store once" is a hidden contract. The compiler cannot check the `!`, on the path that writes the plan and the decision log together (FR-71).
- **Suggested fix:** let `store` return a value and make the service generic: `replan<T>(request: Replan<T>): Promise<T>`. Let `constraints` return `{ constraints, context }`, with the context of the second call passed to `store`. Take the edit ID in one place, at the turn.

### CQ-P7-04 – `decision.service.ts` does four jobs in 340 lines

- **Severity:** Low
- **Where:** `apps/api/src/decision/decision.service.ts:251` (`log`), `:309` (`names`), `:191` (`reject`)
- **Evidence:** the file holds the two decisions, the write transaction, the building of the log entries and the lookup of names and windows. `log` has 56 lines and complexity 9: it reads the optimal plan and the edits, works out the costs with a nested `?:` (:281), builds two kinds of entries and writes them. The class has 8 injected dependencies.
- **Why it matters:** the order of the writes is the important part of this service (BR-30, FR-71), and it is surrounded by mapping code.
- **Suggested fix:** move the building of entries to a pure `logEntries(...)` next to `snapshots.ts`, and `names` to a small provider of the decision module. `DecisionService` keeps the transaction and its order.

### CQ-P7-05 – The fuel names are looked up in the same way in seven places

- **Severity:** Low
- **Where:** `apps/api/src/decision/decision.service.ts:244` and `:310`, `apps/api/src/edit/edit.service.ts:243`, `apps/api/src/routing/plan.service.ts:152`, `apps/api/src/routing/plan-maker.ts:201` and `:233`, `apps/api/src/routing/plan-rows.ts:116`
- **Evidence:** each builds `new Map(….map((f) => [f.fuel_type_id, f.name]))`, most of them followed by `names.get(id) ?? id`. In `plan-maker.ts`, `refuseLeftOut` builds the map and then calls `refuse`, which builds it again.
- **Why it matters:** jscpd does not see it (too short), but the copies in the decision, edit and plan-maker files (five of the seven) are new files of this phase.
- **Suggested fix:** one `fuelNames(tx): Promise<(id: string) => string>` in `ReferenceDataRepository`, and one pure `nameOf(fuels)` for the two routing files.

### CQ-P7-06 – "The shown total is the sum of the shown route costs" is written in three places

- **Severity:** Low
- **Where:** `apps/api/src/routing/stored-result.ts:121` (`totalCost`), `apps/api/src/routing/plan-view.ts:74` (`shownTotal`), `apps/api/src/cost/engine/cost-calculator.ts` (`planCost`)
- **Evidence:** both routing files add up the cents of the routes and build `{ ...total, cents, shownUsd: cents / 100 }`. They treat a route without a cost differently: `shownTotal` returns `null`, `totalCost` counts it as 0 (`r.cost?.cents ?? 0`). The result is the same today only because the stored total is null whenever a route cost is.
- **Why it matters:** AC-16 belongs to MOD-COST. CQ-P6-05 made one `costFromStored`, and this phase added a new copy of the other half of the rule.
- **Suggested fix:** a `planCostFromStored(totalUsd, routeUsd[])` beside `costFromStored`, used by both. The copy in the validator stays, on purpose.

### CQ-P7-07 – Trip and tank keys, and "no constraints", written by hand next to a helper

- **Severity:** Low
- **Where:** trip key: `apps/api/src/edit/edit-rows.ts:31`, `:35`; `apps/api/src/edit/engine/edit-analyzer.ts:142`, `:144`; `apps/api/src/routing/plan-rows.ts:215`, `:223`. Tank key: `apps/api/src/routing/stored-result.ts:40`, `:49`; `apps/api/src/routing/engine/insertion-local-search-planner.ts:118`, `:122`. Constraints: `apps/api/src/routing/plan-rows.ts:189`, `planning-problem.ts:300`, `plan.service.ts:29`
- **Evidence:** `` `${r.tanker_id}|${r.trip_no}` `` is written six times although `tripKey` exists, private, in `plan.repository.ts:48`. `stored-result.ts` writes the key of `tankKey` twice. `{ fixed: [], rejected: [] }` is a named constant in one file and a default value in two others.
- **Why it matters:** two ways to build one key can give a silent "not found" (same remark as CQ-P6-09).
- **Suggested fix:** export one `tripKey(tankerId, tripNo)` from the engine's shared types and use `tankKey` in `stored-result.ts`; export `NO_CONSTRAINTS` from `plan-inputs.ts`.

### CQ-P7-08 – Two small calculations are repeated in the edit code

- **Severity:** Low
- **Where:** litres of a stop: `apps/api/src/edit/engine/edit-analyzer.ts:77`, `apps/api/src/edit/engine/quantity-limit.ts:47`, `apps/api/src/routing/engine/recalculate.ts:36`, `apps/api/src/routing/stored-result.ts:52`. Text of the excess: `apps/api/src/decision/overload.ts:36`, `apps/api/src/explanation/edit-reasons.ts:97`
- **Evidence:** the same `quantities.reduce((sum, q) => sum + q.litres, 0)` turns a planned stop into a loaded one in the first three. `` excess.map(([fuel, l]) => `${formatLitres(l)} of ${fuelName(fuel)}`).join(' and ') `` is in both overload texts. `decision.service.ts:57` also formats minutes as "HH:MM", like `timeText` in `edit-reasons.ts:33`, while the opposite, `minutesOf`, is in `data/dates.ts`.
- **Why it matters:** the risk sentence and the refusal of the approval must name the same litres in the same words.
- **Suggested fix:** one `loadsOf(route)` exported by `recalculate.ts` or `construction.ts`; one `excessText(excess, fuelName)` in `edit-reasons.ts`; one `timeOf(minutes)` beside `minutesOf`.

### CQ-P7-09 – The mock writes the edit sentences by hand and finds edits by their text

- **Severity:** Low
- **Where:** `apps/web/src/mocks/handlers/plans.ts:475`, `:522`, `:606-608`, and `quantityEdits`
- **Evidence:** the three sentences repeat TPL-HIST-01, 02 and 03, added to the contracts in this phase. The mock tells which quantity edits are replaced with `e.summary.startsWith(except)`, where `except` is the start of the sentence (`` `Set ${station} ${fuelName(…)} to ` ``).
- **Why it matters:** if a template changes, the mock keeps the old words, and the filter depends on them. The same file already uses `fillTemplate('TPL-UNS-ZERO', {})`.
- **Suggested fix:** use `fillTemplate` for the three sentences, and keep `station_id` and `fuel_type_id` in `EditRecord` to compare them.

### CQ-P7-10 – Comments that no longer match, or are not wrapped

- **Severity:** Low
- **Where:** see the list
- **Evidence:**
  - `packages/sample-data/src/parity/phase-6.ts:5-6`: 409 is left out because "the API has no approvals before Phase 7". It has them now, and the 409 cases are in `phase-7.ts`.
  - `apps/api/test/api/uc-02-resources.flow.e2e-spec.ts:150`: "The decision locks the day's latest version (a later phase; here in SQL …)". `ResourceService.closeDay` does it now.
  - Lines over 120 characters: `apps/api/src/edit/edit-request.ts:1-2`, `apps/api/src/routing/engine/allocation.ts:12`, `apps/api/src/routing/plans.controller.ts:30` (text of the API description), `apps/api/test/support/plan-calls.ts:262`.
- **Why it matters:** the header comments are the main guide to these files.
- **Suggested fix:** correct the two sentences, saying where the 409 cases are, and wrap the lines again.

### CQ-P7-11 – Exports and a value that nothing uses

- **Severity:** Low
- **Where:** `apps/api/src/routing/plan-queue.ts:6`, `apps/api/src/edit/edit-request.ts:69`, `apps/api/src/explanation/edit-reasons.ts:108` and `:140`, `apps/api/src/edit/engine/edit-analyzer.ts:20` and `:27`, `apps/api/src/routing/engine/recalculate.ts:25` and `:28`, `apps/api/src/decision/decision.service.ts:37`
- **Evidence:** `MAX_WAITING`, `RequestedQuantity`, `LimitFacts`, `EditFacts`, `Affected`, `RiskFacts`, `Recalculated` and `Decider` are exported but appear only in their own file. `returnMin` of the `late_second_trip` outcome is read only by `recalculate.spec.ts`; the service uses `tankerId` alone (`edit.service.ts:198`).
- **Why it matters:** an export says "someone depends on this". It is small, and no unused function was found.
- **Suggested fix:** remove the `export` keywords (or use `MAX_WAITING` in the queue tests) and drop `returnMin`.

### CQ-P7-12 – Names that differ from the SDD module table without a note

- **Severity:** Low
- **Where:** `apps/api/src/edit/edit.service.ts:48`, `apps/api/src/edit/engine/edit-analyzer.ts:164`, `apps/api/src/decision/decision.service.ts:101`, `apps/api/src/routing/replan.service.ts:53`
- **Evidence:** the SDD table names `EditService.apply()`, the interface `EditAnalyzer` with `compare()` and `risks()`, `DecisionService.decideAction()`, and `PlanService.replanWithout()` and `replanWithQuantities()`. The code has `edit()`, the function `analyseEdit()`, `decideStop()` and `ReplanService.replan()`. A search of `docs/sdd-deviations.md` for the SDD names finds none.
- **Why it matters:** the SDD wins unless a deviation is written down, and the report will compare the code with this table. The choices are reasonable: one `replan` for both cases avoids a copy.
- **Suggested fix:** one row in `docs/sdd-deviations.md` with the four names and the reason; no change in the code.

### CQ-P7-13 – The fixed-litres rules of the engine are hard to follow in three spots

- **Severity:** Low
- **Where:** `apps/api/src/routing/engine/placement.ts:162` (`fixedStillAway`), `apps/api/src/routing/engine/allocation.ts:221` (`without`), `:201`
- **Evidence:** `fixedStillAway` works out the deciding fuel, the distance order and the stock again inside two nested `every` callbacks, with a slice whose end depends on `isCloser`. `without` returns the warehouse named by a `no_stock` reason, which its name does not say. `cap[i]! >= Math.min(enoughL(f), LITRE_STEP)` is right only because the cap of a fixed fuel is either all its litres or 0; no comment says so there.
- **Why it matters:** `fixedStillAway` repeats the rule of `decide` (Eq. 18) from the other side; a change of one must reach the other.
- **Suggested fix:** take the check of one stop out into a named function (for example `wouldLoadHere`) that states the rule in one sentence; rename `without` to `namedWarehouse`; explain the `Math.min`. Do it with the P8-T9 engine clean-up and run the evaluation again.

### CQ-P7-14 – Test helpers and files that grew too large

- **Severity:** Low
- **Where:** `apps/api/test/support/plan-calls.ts:24`, `apps/api/test/api/plan-edits.e2e-spec.ts`, `apps/api/test/api/plan-inputs-migration.e2e-spec.ts:20-67`
- **Evidence:** `planCalls` is one function of 285 lines with about 20 helpers: HTTP calls, SQL that prepares a day, and assertions. Two of them have almost the same name, `decide` (SQL) and `decide15` / `decide16` (API). `plan-edits.e2e-spec.ts` has 784 lines, the longest test file of the API. `plan-inputs-migration` shares three clones (12, 22 and 13 lines) with `plan-details-migration`, the largest new clones of the phase.
- **Why it matters:** the SQL helpers skip the rules on purpose; mixed with the real calls, a test can use the wrong one. The next migration test would copy the set-up a third time.
- **Suggested fix:** split into `plan-calls.ts` (HTTP) and `plan-sql.ts` (SQL), and rename `decide` to `decideInSql`; move the set-up of a migration test to `test/support/`; split `plan-edits` by subject (reorder and move, reset, limits).

## Checked and found fine

- **Backlog items due in this phase:** CQ-P6-02 (the validator is now 9 files, none above 179 lines), CQ-P6-05 and CQ-P6-08 (`costFromStored`, the comment on `costFlag`), CQ-P6-06 (`planningProblem` and `planRows` are short; the pieces have names) and CQ-P6-16 (`VenziniError` options) are done as described.
- **Validator against engine:** `canHold`, `unloadingTime`, `urgency`, the depot constants and the RISK-02 check repeat the engine and the analyzer. This is deliberate, and `plan-validator.ts:4-7` says why. The files read in the folder import only the shared types and each other.
- **One rule in one place:** `planStatus`, `keepApprovals` and `lockPlan` (`plan-write.ts`) serve the edits, the re-plans and the decisions. `changePct` replaced the inline formula of `compare`. `fewestToRemove` gives the excess of the risk and of the refusal. A reorder uses the same `routeOf` and `summedUp` as a new plan.
- **`UnservedCause`, `RiskCause` and `LimitFacts`** repeat the shapes of the engine (jscpd: 10 lines). Deliberate: Explanation imports nothing from Routing or Edit, and the compiler checks the match where they are called.
- **Complexity:** no new exception was added in the phase. `checkPlan` is at 10 but reads as a list of refusals in the order its comment gives.
- **Folders and layers:** `edit/`, `edit/engine/`, `decision/` and `routing/engine/validator/` follow Appendix B. `DecisionLogRepository` has only `append`, `list` and `get`, as the SDD table says. The new engine files are covered by `engine-purity.spec.ts`, which finds them by folder.
- **Conventions:** no new `.sort()` without a compare function in `apps/api`; no raw colour or `dangerouslySetInnerHTML` in the changed web file; no new `eslint-disable`; no new dependency (`apps/api/package.json` only gains two `perf:` scripts, both with their file).
- **Other clones of the wide scan:** mostly controller import lists, small builders in spec files, and set-up of older test files. The clone inside `stock.ts` (6 lines, a loop header) is not worth a helper.
- **Known open items, not counted again:** `addDays` and `localDate` (CQ-P5-03, CQ-P6-04; `localDate` is now in `plan-maker.ts:49`), `local-search.ts` (CQ-P6-03, now 537 lines), the engine names (CQ-P6-12).
