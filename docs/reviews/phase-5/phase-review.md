# Phase review – Phase 5

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| captain-drop | 5 | 23 Dec 2026 | b5083b9 |

| Metric | Value |
| ------ | ----- |
| Blockers | 0 |
| Total findings | 17 (after duplicates removed; 18 reported) |
| Verdict | **Ready to merge** |

## Summary

All three reviews are present (firewall `security.md`, nitpick `stqa.md`, tidy `code-quality.md`), all
on `b5083b9`. No review reports a High finding, so there is no blocker. Every gate passes: coverage
(96.44% statements, 92.46% branches, engines 99.1%), complexity (lint clean, highest 10 in test code,
8 in production), duplication 0.12%, and the TC-AI-01 accuracy gates (MAPE 8.86%, bias +2.92%, band
coverage 84.06%). No secrets were found. Three findings should be fixed as follow-up tasks: one TC-AI-01b
assertion that can never fail (QA-P5-01), the FR-83 short-history window counted in two production places
(CQ-P5-01), and ALG-08 sentence filling placed outside MOD-EXPL without a deviation record (CQ-P5-02). It
is best to settle CQ-P5-02 before Phase 6, because Phase 6 reuses the TPL-RISK-H family. The other 14 are
nice to have: missing tests for error paths, weak or self-confirming test oracles, two bounded security
notes (no forecast purge yet, single-station warehouse totals), out-of-date comments and deviation rows, and
small duplications. One duplicate was merged: QA-P5-02 = CQ-P5-09, both about the backtest `inputFor` not
being the production `buildInput`. As the task asked, the engine switches used only by the backtest
(backlog P8-T9) are not findings.

## Blockers

None.

## Should fix

| Rank | Original ID(s) | Title | File:line | Suggested fix |
| ---- | -------------- | ----- | --------- | ------------- |
| 1 | QA-P5-01 | TC-AI-01b "elsewhere the rule explains why not" can never fail | `apps/api/test/ai/tc-ai-01b-robustness.spec.ts:117-128` | Replace the `else if` with an assertion the code does not already guarantee: pin 28 of 40 drop and the 12 named series, or check per series `gaps(thinned) ≤ 1`, or `gaps(data) ≥ 2` and `after ≥ before − 1`, or `baseline === 'similar_stations'` and `after === 60`. |
| 2 | CQ-P5-01 | The FR-83 "short history" window is counted in two production places | `apps/api/src/forecast/forecast-input.ts:52`, `apps/api/src/forecast/engine/stat/sales-series.ts:16` | Have `isShortHistory` use the engine's `salesDaysInWindow` and `hasShortHistory`, or export one `hasShortSalesHistory(sales, ref)` from `sales-series.ts` for both. Rename the test oracle in `forecast-engine-rules.ts:27` (for example `oracleSalesDays`). |
| 3 | CQ-P5-02 | ALG-08 sentence filling is outside MOD-EXPL, and the deviation is not recorded | `apps/api/src/forecast/forecast-explanations.ts:1`, `apps/api/src/risk/network-view.ts:29` | Move `highRiskReason`, `shownHours` and the TPL-FC helpers into `apps/api/src/explanation/`, or record the placement in `docs/sdd-deviations.md` before Phase 6 starts. |

## Nice to have

| Rank | Original ID(s) | Title | File:line | Suggested fix |
| ---- | -------------- | ----- | --------- | ------------- |
| 1 | QA-P5-04 | No test for API-10 / API-19 with no sales at all, or for an unexpected engine error | `apps/api/src/forecast/forecast.service.ts:110`, `:173`, `:331` | Add API cases after `DELETE FROM sales_history` (API-10 → 422 "Data unavailable for ST014."; API-19 → 422 network wording). Add a `ForecastService` unit test with an engine that throws a plain `Error`, and expect a rejection. |
| 2 | QA-P5-02 = CQ-P5-09 | TC-AI-01 / backtest build the ForecastInput with their own `inputFor`, not the API's `buildInput` | `apps/api/test/backtest/forecast-backtest.ts:111-150`, `apps/api/test/ai/forecast-evaluation.ts:86` (production: `apps/api/src/forecast/forecast-input.ts:62-92`) | Build a `FuelData` from the sample data and call the production `buildInput`, so `inputFor` keeps only data loading. Or add a check that both builders give equal engine results for all 40 series on one reference date. |
| 3 | QA-P5-05 | The binary-rounding correction of `shownHours` is never tested | `apps/api/src/risk/network-view.ts:16-22`, `apps/api/src/risk/network-view.spec.ts:94-107` | Find an input where `Math.floor(h * 10)` really loses a tenth and add it to the table. If none exists, remove the line and correct the comment. |
| 4 | QA-P5-03 | The SC-08 reason test works out the expected hours the same way the code does | `apps/api/test/backtest/risk-scenarios.seed.spec.ts:104-111` | Expect the literal sentence with "covers 12 hours" (SC-08's pinned 12.03 h). |
| 5 | SEC-P5-02 | A one-station warehouse total equals that station's forecast for a dispatcher | `apps/api/src/forecast/forecast-totals.ts:65`, `apps/api/src/forecast/forecast.service.ts:180` | Decide with the user whether D-17 needs a minimum group size. If so, fold or drop groups with fewer than 2 stations for a dispatcher. Otherwise record it as accepted in `docs/sdd-deviations.md`. |
| 6 | SEC-P5-01 | Stored forecasts grow with no purge and are written by GET requests | `apps/api/src/forecast/forecast.service.ts:337`, `apps/api/prisma/migrations/20261223090000_forecast_api/migration.sql:27` | Build the SDD 5.5.5 purge as planned in the backlog (owner-role job or a narrow `SECURITY DEFINER` function). Consider a smaller back-date window for API-10. |
| 7 | CQ-P5-08 | `evaluate` sits at the complexity limit with four nested loops | `apps/api/test/ai/forecast-evaluation.ts:77` | Extract `pointsOf(...)` for the inner day loop and iterate over a flat list of `(ref, station, fuel)` cases. |
| 8 | QA-P5-06 | TC-AI-01's rolling weekly origins are not recorded as a reading of SDD 8.2 | `apps/api/test/ai/forecast-evaluation.ts:19-25, 73-110`, `docs/sdd-deviations.md` | Add a P5-T7 note row: "4 weekly forecasts, each seeing the sales up to its own reference date, because the horizon is 7 days". |
| 9 | QA-P5-07 | The P5-T4 catalogue row does not list TPL-FC-30 | `docs/sdd-deviations.md:54` | Change the row to "TPL-FC-10 to 30" and name the empty-tank case. |
| 10 | CQ-P5-06 | Comments that no longer match the code | `apps/api/src/forecast/forecast-explanations.ts:1`, `apps/api/src/forecast/forecast-input.ts:34`, `apps/api/test/backtest/forecast-backtest.ts:108` | Update the three comments: "TPL-FC-01 to 30", `tpl-1.3.0` (also the spec header); "see `buildInput`"; "the input `buildInput` builds". |
| 11 | CQ-P5-04 | `fuelSales` is a copy of `regionSalesHistory`, which no source code uses any more | `apps/api/src/data/reference-data.repository.ts:194`, `:226` | Delete `regionSalesHistory` and its e2e case, or make it call `fuelSales` with the region's station IDs, and fix the comment. |
| 12 | CQ-P5-05 | `gapShare` is exported only for its test; the engine computes the same thing inline | `apps/api/src/forecast/engine/stat/confidence.ts:165`, `apps/api/src/forecast/engine/stat/statistical-engine.ts:56` | Use `gapShare` in `withConfidence`, or delete it and test g through `withConfidence`. |
| 13 | CQ-P5-07 | `ForecastService.make` repeats the stored-row matching rule | `apps/api/src/forecast/forecast.service.ts:320-321`, `:342-344` | Make one `findRow(rows, key)` helper (or reuse the repository's `sameKey`). |
| 14 | CQ-P5-03 | Three separate "add days to a local date" helpers | `apps/api/src/risk/risk.service.ts:12-14`, `apps/api/src/forecast/engine/stat/days.ts:2-6`, `apps/api/src/testing/forecast-engine-rules.ts:22-23` | Keep one `addDays` in `apps/api/src/data/dates.ts` and use it everywhere. Move `mean` and `clamp` to `stat/math.ts`. |

No finding was moved from its mapped level.

## Gate numbers (as reported)

From nitpick (`stqa.md`):

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| Statements (API `src`) | ≥ 80% | 96.44% (1,953 of 2,025) | pass |
| Branches (API `src`) | ≥ 70% | 92.46% (1,043 of 1,128) | pass |
| Engine lines (`src/**/engine/**`) | ≥ 80% | 99.1% (315 of 318); Phase 5 engines 98.8% (250 of 253); lowest file `statistical-engine.ts` 92.59% | pass |
| Contracts (`stockout.ts`, ALG-09) | (engine lines) | contracts 95.25% statements, `stockout.ts` 100% | pass |
| Cyclomatic complexity | ≤ 10 per function | `pnpm lint` clean | pass |
| Duplication | < 3% | 0.12% in the phase's source | pass |
| TC-AI-01 MAPE | ≤ 15% | 8.86% (1,079 held-back days) | pass |
| TC-AI-01 bias | \|bias\| ≤ 5% | +2.92% | pass |
| TC-AI-01 80% band coverage | ≥ 75% | 84.06% | pass |
| Vulnerabilities | 0 critical / high | firewall's review (planned Phase 3 tooling) | n/a here |

Test runs (nitpick): the second `pnpm test:cov` run passed (contracts 84 tests, sample-data 58, API 87 files
with 1,557 passed and 1 todo). The first run had 9 API files fail on a Postgres advisory-lock timeout
(P1002) caused by a parallel run on the same database, with no assertion failure.

From tidy (`code-quality.md`):

| Metric | Value |
| ------ | ----- |
| Highest complexity | 10: `evaluate` (`apps/api/test/ai/forecast-evaluation.ts:77`), at the limit of 10. In production source the highest is 8: `ForecastService.totals` (`forecast.service.ts:149`) and `holidayFactor` (`engine/stat/factors.ts:90`) |
| Duplication % | 0.12% (12 of 9,636 lines, 1 clone) across `apps/api/src/{forecast,risk,data,testing}` and `packages/contracts/src` (88 files). Test tooling and the phase's e2e specs: 1.19% (39 of 3,266 lines, 5 small clones) |

From firewall (`security.md`): High 0 / Medium 0 / Low 2; secrets found 0.

## Duplicates merged

- **QA-P5-02 = CQ-P5-09**: same file (`apps/api/test/backtest/forecast-backtest.ts:111`, `inputFor`) and the
  same problem. The evaluation builds its input apart from the production `buildInput`, with every peer as
  `similarStations` and `pastDeliveries: []`. Both reviews rated it Low.

Related but kept separate, because the files and the fixes differ:

- QA-P5-07 (`docs/sdd-deviations.md:54` omits TPL-FC-30) and CQ-P5-06 (the `forecast-explanations.ts:1`
  header says "TPL-FC-01 to 29, tpl-1.2.0"). Both come from TPL-FC-30 being added in P5-T4.
- CQ-P5-02 (placement of `shownHours` / `highRiskReason`) and QA-P5-05 (an untested branch inside
  `shownHours`).
