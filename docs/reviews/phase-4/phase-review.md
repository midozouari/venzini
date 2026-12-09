# Phase review – Phase 4

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| captain-drop | 4 | 09 Dec 2026 | e2e9168 |

| Metric | Value |
| ------ | ----- |
| Blockers | 0 |
| Total findings | 8 (after duplicates removed) |
| Verdict | **Ready to merge** |

All three reviews are present (`security.md`, `stqa.md`, `code-quality.md`), all at commit `e2e9168`.
Phase 4 (Resources: API-06, API-07 with the day lock and BR-30, API-08 trip times and cancel under SM-03,
API-P3 trips list, mock parity) has no blocker. Firewall found no security finding and no secret. Nitpick
reports every coverage gate passing (95.41% statements, 91.74% branches, 1186 API tests green) and three
low test-design defects. The most important one is QA-P4-01: API-08 accepts trips of a decided but
non-current plan that API-P3 never lists, and this contradicts the P4-T5 note in `docs/sdd-deviations.md`.
Tidy reports one medium finding: the two MVP mock handlers grew to complexity 17 while their
`MVP baseline P2-T8` labels still say 14 and 16. Tidy also reports four low clean-up items. The one
should-fix item and the seven nice-to-have items can be planned as follow-up tasks.

## Blockers

None.

## Should fix

| Rank | Original ID(s) | Title | File:line | Suggested fix |
| ---- | -------------- | ----- | --------- | ------------- |
| 1 | CQ-P4-01 | Both mock resource handlers became more complex (now 17), but their baseline labels did not change ((14) and (16)) | `apps/web/src/mocks/handlers/resources.ts:104`, `:210` | Move the new duplicate-row checks and the undecided-route branch into helpers (`checkSaveRows`, `checkTripTimes`, like `resource-save.rules.ts`) to get back to or below the baseline. At minimum, update the labels to the real values. |

## Nice to have

| Rank | Original ID(s) | Title | File:line | Suggested fix |
| ---- | -------------- | ----- | --------- | ------------- |
| 1 | QA-P4-01 | API-08 accepts trips that API-P3 never lists (non-current decided plan), and no test pins the rule | `apps/api/src/resources/trip.rules.ts:56-58`; `apps/api/src/resources/trip.repository.ts:71-74`; `apps/api/test/api/trips-update.e2e-spec.ts:80-85`; `docs/sdd-deviations.md` (P4-T5) | Decide the FR-79 rule. Either refuse non-current plans in API-08 with 409 ERR-VAL-04 (add `is_current` to `SELECT_TRIP` and `checkApproved`), or keep the behaviour and correct the deviation note. Build `newTrip` on a current plan by default and add one explicit test for the non-current case. |
| 2 | QA-P4-02 | Decision table R1-R9 tests a copy of the service's logic, not the service (and the `lockDay` unit case cannot fail) | `apps/api/src/resources/resource-save.rules.spec.ts:333-401`; `apps/api/src/resources/trip.service.spec.ts:141-146` | Drive R1-R9 through `ResourceService.save` with the mocked repository, and add R10 "day locked → 409 ERR-VAL-04". Rename or drop the vacuous `lockDay` case. |
| 3 | CQ-P4-03 | `DayQuery` is used as a path-parameter schema and duplicates `PlanDayQuery` | `packages/contracts/src/resources.ts:106`; `apps/api/src/resources/resources.controller.ts:40`, `:63`; `packages/contracts/src/plans.ts:156` | Keep one `DayParam` in `common.ts` and reuse it for the path, `TripsQuery` and `PlanDayQuery`. Optionally add a `ZodParam` decorator. |
| 4 | CQ-P4-04 | The `TripRecord` test builder is copied in two spec files | `apps/api/src/resources/trip.rules.spec.ts:29`; `apps/api/src/resources/trip.service.spec.ts:31` | Export one `tripRecord(over)` from `src/testing/` (next to `sm-03.ts`) and use it in both specs. |
| 5 | QA-P4-03 | One new contract branch is never taken | `packages/contracts/src/resources.ts:144-145` | Add one case in `packages/contracts/src/validation.test.ts` with a non-object body that asserts the message is not "must be true to cancel the trip". |
| 6 | CQ-P4-02 | Comments that no longer match the code (missing P4-T5) or the 100-column width | `apps/api/src/resources/resources.module.ts:15`; `apps/api/src/resources/resource.service.ts:40`, `:54` | Add "P4-T5 API-P3 trips list" to the module comment, and re-wrap the two JSDoc blocks to 100 columns. |
| 7 | CQ-P4-05 | `handlers/util.ts` is now only a re-export | `apps/web/src/mocks/handlers/util.ts:2` | Import `displayDay` from `@venzini/contracts` in its three importers and delete `util.ts`. |

## Gates (as reported)

**nitpick (`stqa.md`)**

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| Statements (apps/api) | >= 80% | 95.41% (1185/1242) | Pass |
| Branches (apps/api) | >= 70% | 91.74% (600/654) | Pass |
| Engine lines (`src/**/engine/**`) | >= 80% | 100% (`src/data/engine`; Phase 4 adds no engine code) | Pass |
| Cyclomatic complexity | <= 10 | `pnpm lint` clean (no complexity error) | Pass |
| Duplication | < 3% | Measured by tidy (`pnpm dup`) | See tidy |
| Vulnerabilities 0 critical/high | 0 | Snyk, ZAP baseline and Sonar run in CI since P3 | In CI |
| Forecast accuracy (MAPE <= 15%) | <= 15% | No forecast code in this phase | Planned (P5/P6) |

Tests: API 58 files and 1186 tests, all passed. Contracts 94.98% / 85.21% (74 tests). Sample-data
96.65% / 83.36% (58 tests).

**tidy (`code-quality.md`)**

| Metric | Value |
| ------ | ----- |
| Highest complexity | 7 in the API code (`nextTrip`, `checkTimes`, the `ResourceService.writeVersion` transaction callback). The two MVP mock handlers in `apps/web/src/mocks/handlers/resources.ts` are both at 17 under their `MVP baseline P2-T8` exceptions (see CQ-P4-01) |
| Duplication % | 0.69% (23 of 3,327 lines, 2 clones) on the phase's source; 0.44% (15 of 3,421 lines, 2 clones) on the phase's API and mock tests |

**firewall (`security.md`):** High 0 / Medium 0 / Low 0; secrets found 0.

Note: nitpick's "Cyclomatic complexity: Pass" and tidy's CQ-P4-01 do not conflict. Lint is clean because
the two mock handlers keep their existing disables. I checked `apps/web/src/mocks/handlers/resources.ts:104`
and `:210`: they still carry the labels `(14)` and `(16)`, as tidy reports.

## Duplicates merged

None. No two findings from different agents cover the same file and the same problem. QA-P4-03 and
CQ-P4-03 both cite `packages/contracts/src/resources.ts`, but at different lines (144-145 and 106) and for
different problems (an untested branch, and schema naming and duplication), so they stay separate.
