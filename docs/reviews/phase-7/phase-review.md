# Phase review – Phase 7

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| captain-drop | 7 | 27 Dec 2026 | 23f9e42 |

| Metric | Value |
| ------ | ----- |
| Blockers | 0 |
| Total findings | 22 (22 reported, no duplicates) |
| Verdict | **Ready to merge** |

## Summary

All three reviews are present (firewall `security.md`, nitpick `stqa.md`, tidy `code-quality.md`), all on
`23f9e42`. No review reports a High finding, and none was raised to blocker. Every measured gate passes and no
secret was found. Five findings are "should fix" and 17 are "nice to have". Four are best done before the merge,
because they concern what the manager is told or what is written for good in the decision log: the two missing tests
(QA-P7-01, QA-P7-02), the wrong sentence in the reset dialog (CQ-P7-01) and the note with only spaces (QA-P7-03).
This is a recommendation; the others can be planned as follow-up tasks.

## Blockers

None.

## Should fix

| Rank | Original ID(s) | Title | File:line | Suggested fix |
| ---- | -------------- | ----- | --------- | ------------- |
| 1 | QA-P7-01 | Edits and decisions are never tested on a plan without a known cost | `apps/api/src/decision/decision.service.ts:267`, `apps/api/src/routing/stored-result.ts:89`, `:114`, `:122` | One API test with a planned tanker without consumption: move a stop, check the empty cost fields and no RISK-07, move it back, approve it, read the entry through API-18. |
| 2 | QA-P7-02 | No test checks the delivery window written in the decision log | `apps/api/src/decision/decision.service.ts:322`, `apps/api/test/api/decision-log.e2e-spec.ts:72` | Generate a plan, change the station's window through API-05, approve, and expect the old window in the entry. Add the case of a plan without inputs, which takes today's window. |
| 3 | CQ-P7-01 | The reset dialog promises something the phase changed | `apps/web/src/features/planner/ImpactBar.tsx:214` | For example "Approvals are kept only for deliveries whose tanker, litres and arrival do not change." Do it now, or add it to the Phase 8 list. |
| 4 | CQ-P7-03 | Re-plan callers get their results out of callbacks through outer variables | `apps/api/src/routing/replan.service.ts:15-34`, `apps/api/src/edit/edit.service.ts:88-124`, `apps/api/src/decision/decision.service.ts:195-234` | Let `store` return a value (`replan<T>`), let `constraints` return `{ constraints, context }`, and take the edit ID in one place, at the turn. |
| 5 | CQ-P7-02 | Two complexity exceptions grew, and their numbers are no longer true | `apps/web/src/mocks/handlers/plans.ts:418`, `apps/web/src/features/planner/ImpactBar.tsx:28` | Split the handler into `resetEdit`, `reorderEdit`, `moveEdit` and `quantityEdit`; move the cost lines to a `CostComparison` component; correct the four numbers in the comments. |

## Nice to have

| Rank | Original ID(s) | Title | File:line | Suggested fix |
| ---- | -------------- | ----- | --------- | ------------- |
| 1 | QA-P7-03 | A note with only spaces is stored as spaces | `apps/api/src/decision/decision.service.ts:291`, `packages/contracts/src/plans.ts:324` | Store null when the trimmed note is empty, in the API and the mock. Test `''`, `'   '` and no note. Decide whether other notes keep their outer spaces. |
| 2 | QA-P7-04 | A rejection is refused for one reason only in the tests | `apps/api/src/routing/plan-maker.ts:203`, `apps/api/test/api/plan-rejections.e2e-spec.ts:268`, `apps/api/test/api/decisions.e2e-spec.ts:77` | Add the two other causes (fixed litres of another station, a day outside the 7 forecast days) with the exact text and "no table changed". Check that the second text helps the manager. |
| 3 | QA-P7-05 | Three tests check less than their name says | `apps/api/test/api/decisions-races.e2e-spec.ts:153`, `apps/api/test/api/decisions.e2e-spec.ts:166`, `apps/api/test/api/plan-edits-races.e2e-spec.ts:153` | Compare every row before and after the late rejection and check its code; give the first approval another moment and compare it; check the statuses of the three answers. |
| 4 | SEC-P7-02 | `plan_edit` is append-only by convention, not by database rights | `apps/api/src/edit/edit.repository.ts:7`, `apps/api/prisma/migrations/20261203140000_decision_log_protection/migration.sql:139` | Revoke UPDATE, DELETE and TRUNCATE on `plan_edit` from `venzini_app` in a new migration and extend the role test. First check that no job or test helper needs these rights. |
| 5 | SEC-P7-01 | Re-plans through edits and rejections use the general rate limit, and each one stores a whole plan | `apps/api/src/edit/edits.controller.ts:19`, `apps/api/src/decision/decisions.controller.ts:29` | Confirm the accepted risk in `docs/sdd-deviations.md`, or give re-planning requests their own limit, higher than 6 per minute. |
| 6 | SEC-P7-03 | New text inputs without a maximum length | `packages/contracts/src/plans.ts:265`, `:271`, `:272`, `:278`, `:279`, `:297`; `packages/contracts/src/decisions.ts:26`, `:27` | One shared ID schema in `common.ts` with a short maximum. Keep the present answer for an unknown but well-formed ID. |
| 7 | CQ-P7-12 | Names that differ from the SDD module table without a note | `apps/api/src/edit/edit.service.ts:48`, `apps/api/src/edit/engine/edit-analyzer.ts:164`, `apps/api/src/decision/decision.service.ts:101`, `apps/api/src/routing/replan.service.ts:53` | One row in `docs/sdd-deviations.md` with the four names and the reason; no code change. |
| 8 | CQ-P7-10 | Comments that no longer match, or are not wrapped | `packages/sample-data/src/parity/phase-6.ts:5-6`, `apps/api/test/api/uc-02-resources.flow.e2e-spec.ts:150`, and the long lines listed in `code-quality.md` | Correct the two sentences, saying where the 409 cases are, and wrap the lines. |
| 9 | CQ-P7-06 | "The shown total is the sum of the shown route costs" is written in three places | `apps/api/src/routing/stored-result.ts:121`, `apps/api/src/routing/plan-view.ts:74`, `apps/api/src/cost/engine/cost-calculator.ts` (no line given) | A `planCostFromStored(totalUsd, routeUsd[])` beside `costFromStored`, used by both routing files. The copy in the validator stays. |
| 10 | CQ-P7-08 | Two small calculations are repeated in the edit code | `apps/api/src/edit/engine/edit-analyzer.ts:77`, `apps/api/src/edit/engine/quantity-limit.ts:47`, `apps/api/src/routing/engine/recalculate.ts:36`, `apps/api/src/routing/stored-result.ts:52`, `apps/api/src/decision/overload.ts:36`, `apps/api/src/explanation/edit-reasons.ts:97` | One `loadsOf(route)`, one `excessText(excess, fuelName)` and one `timeOf(minutes)` beside `minutesOf`. |
| 11 | CQ-P7-07 | Trip and tank keys, and "no constraints", written by hand next to a helper | `apps/api/src/edit/edit-rows.ts:31`, `apps/api/src/edit/engine/edit-analyzer.ts:142`, `apps/api/src/routing/plan-rows.ts:189`, `:215`, `apps/api/src/routing/stored-result.ts:40`, and the others listed in `code-quality.md` | Export one `tripKey(tankerId, tripNo)`, use `tankKey` in `stored-result.ts`, and export `NO_CONSTRAINTS` from `plan-inputs.ts`. |
| 12 | CQ-P7-05 | The fuel names are looked up in the same way in seven places | `apps/api/src/decision/decision.service.ts:244`, `:310`; `apps/api/src/edit/edit.service.ts:243`; `apps/api/src/routing/plan.service.ts:152`; `apps/api/src/routing/plan-maker.ts:201`, `:233`; `apps/api/src/routing/plan-rows.ts:116` | One `fuelNames(tx)` in `ReferenceDataRepository`, and one pure `nameOf(fuels)` for the two routing files. |
| 13 | CQ-P7-09 | The mock writes the edit sentences by hand and finds edits by their text | `apps/web/src/mocks/handlers/plans.ts:475`, `:522`, `:606-608` | Use `fillTemplate` for the three sentences, and compare `station_id` and `fuel_type_id` kept in `EditRecord`. |
| 14 | CQ-P7-04 | `decision.service.ts` does four jobs in 340 lines | `apps/api/src/decision/decision.service.ts:191`, `:251`, `:309` | Move the building of entries to a pure `logEntries(...)` and `names` to a small provider. `DecisionService` keeps the transaction and its order. |
| 15 | CQ-P7-14 | Test helpers and files that grew too large | `apps/api/test/support/plan-calls.ts:24`, `apps/api/test/api/plan-edits.e2e-spec.ts`, `apps/api/test/api/plan-inputs-migration.e2e-spec.ts:20-67` | Split into `plan-calls.ts` (HTTP) and `plan-sql.ts` (SQL), rename `decide` to `decideInSql`, share the migration set-up, and split `plan-edits` by subject. |
| 16 | CQ-P7-11 | Exports and a value that nothing uses | `apps/api/src/routing/plan-queue.ts:6`, `apps/api/src/edit/edit-request.ts:69`, `apps/api/src/explanation/edit-reasons.ts:108`, `:140`, `apps/api/src/edit/engine/edit-analyzer.ts:20`, `:27`, `apps/api/src/routing/engine/recalculate.ts:25`, `:28`, `apps/api/src/decision/decision.service.ts:37` | Remove the `export` keywords (or use `MAX_WAITING` in the queue tests) and drop `returnMin`. |
| 17 | CQ-P7-13 | The fixed-litres rules of the engine are hard to follow in three spots | `apps/api/src/routing/engine/placement.ts:162`, `apps/api/src/routing/engine/allocation.ts:201`, `:221` | Name the check of one stop, rename `without` to `namedWarehouse`, explain the `Math.min`. Do it with the P8-T9 engine clean-up and run the evaluation again. |

No finding was moved from its mapped level.

## Gate numbers (as reported)

From nitpick (`stqa.md`):

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| Statements | ≥ 80% | 98.29% (4,783 / 4,866) | pass |
| Branches | ≥ 70% | 95.28% (2,343 / 2,459) | pass |
| Engine lines (`src/**/engine/**`) | ≥ 80% | threshold met; `routing/engine` 99.86%, `routing/engine/validator` 100%, lowest engine folder (`forecast/engine/stat`) 98.61% | pass |
| Routing module lines (`src/routing/**`, P6-T7) | ≥ 80% | threshold met; `src/routing` 98.6% | pass |
| Complexity | ≤ 10 per function | `pnpm lint` clean; `apps/api` has no exception outside generated code, the web app and the packages only those marked "MVP baseline P2-T8" | pass |
| Forecast MAPE, bias, band (TC-AI-01) | ≤ 15%, ≤ 5%, ≥ 75% | the gated tests are part of the run and passed | pass |
| Duplication | < 3% | measured by tidy | – |

Test runs (nitpick): `pnpm test:cov`, `apps/api` part, 148 files, 2,772 tests, all passed (436 s). `pnpm test`: all
passed. `pnpm typecheck`: clean. Defects found: 5 (0 High, 2 Medium, 3 Low).

From tidy (`code-quality.md`):

| Metric | Value |
| ------ | ----- |
| Highest complexity | Code under the lint limit: 10, at the limit of 10: `checkPlan` (`apps/api/src/routing/plan-write.ts:17`), new. Also at 10 in the routing module: `checkQuantity`, `checkFallbacks`, `checkRouteCosts`, `search`, `missingResources`. Under an exception: 43, the mock's API-13 handler (`apps/web/src/mocks/handlers/plans.ts:419`), whose comment says 40 (CQ-P7-02). Known "MVP baseline P2-T8" exceptions: 35 |
| Duplication % | 1.07% (632 of 58,833 lines, 66 clones) over the changed folders of `apps/api/src`, `apps/api/test`, `packages/contracts/src`, `packages/sample-data/src`, `apps/web/src/mocks` and `apps/web/src/features/planner`. `decision`, `edit`, `routing`, `explanation` and `cost` of `apps/api/src` alone: 0.49% (72 of 14,775 lines, 9 clones) |
| Findings | 14 (3 Medium, 11 Low) |

From firewall (`security.md`): High 0 / Medium 0 / Low 3; secrets found 0.

## Duplicates merged

None: no two findings describe the same problem in the same file.

Related but kept separate:

- CQ-P7-01 and CQ-P7-02 both touch `ImpactBar.tsx`: a wrong sentence, and complexity.
- QA-P7-01, QA-P7-02, QA-P7-03 and CQ-P7-04 all touch `decision.service.ts`. The missing tests are best added before
  the file is split.
- QA-P7-01 and CQ-P7-06 both concern plans without a cost: a missing test, and a rule written more than once.

## Not checked

- captain-drop has no shell: nothing was run, no source file was opened, and the commit was not compared with the
  working tree.
- Deduced from reading, not tried (from nitpick): that no test would fail without the window loop (QA-P7-02), and that
  a note of spaces is stored as spaces (QA-P7-03).
- Not run by any reviewer, as reported: the Playwright tests, the `perf:*` commands and gitleaks. Load, stress and soak
  tests and the full ZAP scan are planned for Phase 8.
- nitpick could not open the SDD and SRS PDFs. tidy used a text copy of the SDD for the names.
- Still open from Phase 6, for Phase 8 (from firewall): the database query timeout (SEC-P6-03), the worker memory limit
  (SEC-P6-04) and NUL characters in the older free-text fields (SEC-P6-05).
