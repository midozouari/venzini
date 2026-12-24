# Code quality – Phase 5

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| tidy | 5 | 23 Dec 2026 | b5083b9 |

| Metric | Value |
| ------ | ----- |
| Highest complexity | 10: `evaluate` (`apps/api/test/ai/forecast-evaluation.ts:77`), at the limit of 10. In production source the highest is 8: `ForecastService.totals` (`forecast.service.ts:149`) and `holidayFactor` (`engine/stat/factors.ts:90`) |
| Duplication % | 0.12% (12 of 9,636 lines, 1 clone) across `apps/api/src/{forecast,risk,data,testing}` and `packages/contracts/src` (88 files). Test tooling and the phase's e2e specs: 1.19% (39 of 3,266 lines, 5 small clones) |
| Findings | 9 |

Scope: `git diff 97d7008...b5083b9`, 111 files. Generated files were not reviewed for style: fixtures, `graphify-out/`, the Prisma client and the prompt log. Source documents: `build/pdf-text/sdd.txt` was readable and was used to check Figure 6, Appendix B and the API table. "API-19" in the task means `GET /forecasts/totals` (SDD 5.6.4, `sdd.txt:1940`). The PDF text puts it in the wrong row of the summary table (`sdd.txt:1710`). No separate risk or stockout endpoint exists: time to stockout is the shared `stockout()` in `packages/contracts/src/stockout.ts`. As asked, the engine switches used only by the backtest (backlog P8-T9) are not reported.

## Findings

### CQ-P5-01 – The FR-83 "short history" window is counted in two production places

- **Severity:** Medium
- **Where:** `apps/api/src/forecast/forecast-input.ts:52`, `apps/api/src/forecast/engine/stat/sales-series.ts:16`
- **Evidence:** the service decides on its own whether a tank has a short history: `isShortHistory(sales, referenceDate)` builds `new Set(dayRange(addDays(referenceDate, -(SALES_WINDOW_DAYS - 1)), referenceDate))` and counts the sales dates inside it. The engine makes the same decision with different code: `salesDaysInWindow(series, referenceDate)` = `daysEndingOn(referenceDate, SALES_WINDOW_DAYS).filter((d) => series.has(d)).length`. A third copy, also named `salesDaysInWindow`, sits in `apps/api/src/testing/forecast-engine-rules.ts:27`. That one is a test oracle, so keeping it independent is fine. `buildInput` (`forecast-input.ts:65-79`) and `ForecastService.loadOne` (`forecast.service.ts:138`) rely on the service's answer always matching the engine's.
- **Why it matters:** if the two ever disagree, for example over a window edge or duplicate dates, the service either leaves out the peers the engine needs (the engine then throws `NoUsableSalesError`, so the answer becomes a wrong 422) or passes peers the engine does not read (so `input_version` changes for nothing, against NFR-13 row reuse). The service already imports from `sales-series.ts` (`NoUsableSalesError`), so one shared helper costs nothing.
- **Suggested fix:** have `isShortHistory` call the engine's `salesDaysInWindow(toSeries(sales), ref)` together with `hasShortHistory`, or export one `hasShortSalesHistory(sales, ref)` from `sales-series.ts` and use it in both places. Keep the test oracle separate, but give it another name (for example `oracleSalesDays`) so it is not confused with the engine helper.

### CQ-P5-02 – ALG-08 sentence filling is outside MOD-EXPL, and the deviation is not recorded

- **Severity:** Medium
- **Where:** `apps/api/src/forecast/forecast-explanations.ts:1`, `apps/api/src/risk/network-view.ts:29`
- **Evidence:** SDD Appendix B lists `explanation/  # MOD-EXPL + template catalogue (ALG-08)`, and Figure 6 lists `MOD-EXPL ExplanationModule` (CMP-EXPL, internal). Phase 5 puts the forecast sentences (TPL-FC-01 to 30) in `forecast/forecast-explanations.ts` and the FR-27 high-risk reason (`highRiskReason`, the TPL-RISK-H family) in `risk/network-view.ts`. The `RiskModule` JSDoc (`risk.module.ts:15`) even names "Explanation" as an allowed dependency. `docs/sdd-deviations.md` has no entry for this placement.
- **Why it matters:** the CLAUDE.md working rules say the SDD structure is followed and every deviation is told. Backlog item "Open for Phase 6 (P5-T7, FR-27, TC-AI-04c)" needs the same TPL-RISK-H family "with hours rounded down as in API-09" for plan stop reasons. Because `highRiskReason` and `shownHours` live in a view file of RiskModule, RoutingModule will either import a view helper or copy it.
- **Suggested fix:** move `highRiskReason`, `shownHours` and the TPL-FC helpers into `apps/api/src/explanation/` (pure functions, maybe with a thin `ExplanationModule`), or record the placement as a deviation in `docs/sdd-deviations.md` before Phase 6 starts.

### CQ-P5-03 – Three separate "add days to a local date" helpers

- **Severity:** Low
- **Where:** `apps/api/src/risk/risk.service.ts:12-14`, `apps/api/src/forecast/engine/stat/days.ts:2-6`, `apps/api/src/testing/forecast-engine-rules.ts:22-23`
- **Evidence:** `risk.service.ts` defines its own `const DAY_MS = 86_400_000; const nextDay = (day) => new Date(Date.parse(\`${day}T00:00:00Z\`) + DAY_MS)...`. This is `addDays(day, 1)` from `days.ts`, which repeats the same `DAY_MS` constant. `forecast-engine-rules.ts` adds a third version, `addDays = (day, n) => fromDbDate(new Date(toDbDate(day).getTime() + n * 86_400_000))`, and `data/dates.ts:19` hard-codes the same constant again. On top of that, `days.ts` also holds `mean` and `clamp`, which are not about days.
- **Why it matters:** local-date arithmetic gets three slightly different versions (one checks its input with `toDbDate`, the others do not). The P4 review already had to clean up repeated date helpers (CQ-P4-05).
- **Suggested fix:** keep one `addDays` in `apps/api/src/data/dates.ts`. It is pure, so engines may import it under `engine-purity.spec.ts`. Use it in `RiskService` and `forecast-engine-rules.ts`, and move `mean` and `clamp` to a small `stat/math.ts`.

### CQ-P5-04 – `fuelSales` is a copy of `regionSalesHistory`, which no source code uses any more

- **Severity:** Low
- **Where:** `apps/api/src/data/reference-data.repository.ts:194`, `apps/api/src/data/reference-data.repository.ts:226`
- **Evidence:** jscpd reports the only clone in the phase's source: `reference-data.repository.ts [207:70 - 218:8]` and `[237:7 - 251:8]` (the same `orderBy` and `rows.map(... station_id, date, litres ...)`). The new `fuelSales` (one query per fuel) now does the similar-stations job. `regionSalesHistory` is no longer called anywhere in `src` (its only caller is `test/api/data-module.e2e-spec.ts:158`). Its JSDoc still says it is "the similar-stations fallback (ALG-01, FR-83)".
- **Why it matters:** dead repository code with a misleading comment invites the next reader to use the wrong query.
- **Suggested fix:** delete `regionSalesHistory` and its e2e case, or change it to call `fuelSales` with the region's station IDs, and fix the comment.

### CQ-P5-05 – `gapShare` is exported only for its test, and the engine computes the same thing inline

- **Severity:** Low
- **Where:** `apps/api/src/forecast/engine/stat/confidence.ts:165`, `apps/api/src/forecast/engine/stat/statistical-engine.ts:56`
- **Evidence:** `export function gapShare(own, referenceDate, params) { return gapDays(...) / params.gapWindowDays; }` is used only in `confidence.spec.ts`. `withConfidence` computes `const g = gaps / params.confidence.gapWindowDays;` itself.
- **Why it matters:** a dead export added in this phase, and the g of Eq. 9 is written in two places.
- **Suggested fix:** either use `gapShare` in `withConfidence` (it still needs `gaps` for the notes, so derive g from it with one helper), or delete `gapShare` and test g through `withConfidence`.

### CQ-P5-06 – Comments that no longer match the code

- **Severity:** Low
- **Where:** `apps/api/src/forecast/forecast-explanations.ts:1`, `apps/api/src/forecast/forecast-input.ts:34`, `apps/api/test/backtest/forecast-backtest.ts:108`
- **Evidence:**
  - `forecast-explanations.ts:1` says "TPL-FC-01 to 29, catalogue tpl-1.2.0", but the file fills `TPL-FC-30` (line 238) and `TEMPLATE_CATALOG_VERSION` is `'tpl-1.3.0'` (`templates.ts:3`). The spec header at `forecast-explanations.spec.ts:1` has the same out-of-date version.
  - `forecast-input.ts:34` says "only the stations loaded (see similarFor)", but there is no `similarFor` anywhere in the repo.
  - `forecast-backtest.ts:108` says "The ForecastInput ForecastModule will build in P5-T4", but P5-T4 is done and production builds the input with `buildInput`.
- **Why it matters:** CLAUDE.md working rules and the earlier finding CQ-P4-02: out-of-date comments mislead the reader of the engine and sentence code.
- **Suggested fix:** update the three comments (`TPL-FC-01 to 30`, `tpl-1.3.0`; "see `buildInput`"; "the input `buildInput` builds").

### CQ-P5-07 – `ForecastService.make` repeats the stored-row matching rule

- **Severity:** Low
- **Where:** `apps/api/src/forecast/forecast.service.ts:320-321`, `apps/api/src/forecast/forecast.service.ts:342-344`
- **Evidence:** `storedOf = (key) => stored.find((s) => s.station_id === key.station_id && s.input_version === key.input_version)`, and a few lines later `all.find((s) => s.station_id === key.station_id && s.input_version === key.input_version)`.
- **Why it matters:** the rule for which stored row belongs to a key is written twice in a 43-line method. If it ever changes (for example to also compare the fuel), one copy can be missed.
- **Suggested fix:** make one `findRow(rows, key)` helper (or reuse the repository's `sameKey`) and call it in both places.

### CQ-P5-08 – `evaluate` sits at the complexity limit with four nested loops

- **Severity:** Low
- **Where:** `apps/api/test/ai/forecast-evaluation.ts:77`
- **Evidence:** cyclomatic complexity 10 (limit 10): `for` reference dates, then `for` stations, then `for` fuels, then `for` days with `continue`s and an `options.adapt ?` choice inside. `expectedDays` (line 113) is at 9.
- **Why it matters:** one more condition in TC-AI-01 breaks the lint gate, and the nesting makes the "held-back day with a sale" rule hard to see.
- **Suggested fix:** extract `pointsOf(result, actuals, week, station, fuel)` for the inner day loop, and iterate over a flat list of `(ref, station, fuel)` cases.

### CQ-P5-09 – The AI evaluation builds its ForecastInput with its own copy of `buildInput`

- **Severity:** Low
- **Where:** `apps/api/test/backtest/forecast-backtest.ts:111`
- **Evidence:** `inputFor` builds the engine input by hand. It always passes every peer as `similarStations` (production does this only for a short history, `forecast-input.ts:66`) and always passes `pastDeliveries: []`. TC-AI-01 (`forecast-evaluation.ts:86`) and the backtest both use it.
- **Why it matters:** the evaluation judges the engine on an input path that production never takes. Today the results are the same, because fc-stat ignores peers for a long history and does not use orders. When the input rules change (Phase 9 model, orders), the two builders will drift apart without warning.
- **Suggested fix:** build a `FuelData` from the sample data and call the production `buildInput(tank, data)`, so `inputFor` keeps only the data loading.

## Checked and found fine

- **API-09 / API-10 / API-19 shared logic:** forecasts are made in one place. `ForecastService.makeFuel` → `load` → `make` serves API-19 (`totals`) and API-09 (`latestForecasts`), and API-10 uses the same `load` and `make` through `loadOne`, so all three reuse the same stored rows and inputs. `RiskService` gets forecasts only through `ForecastService.latestForecasts`, with no copied query code. Time to stockout (Eq. 13–14) is the single `stockout()` in `packages/contracts/src/stockout.ts`, used by both `tankLevelFactor` and `Alg03RiskScorer.scoreTank`. Risk bands come from `riskLevelFromHours` and station risk from `highestRisk` in contracts. The controllers are thin (parse, role check, call the service).
- **Duplication:** 0.12% in the phase's source, well under the 3% gate. The one clone is CQ-P5-04. Test tooling is at 1.19% (small setup blocks repeated in `perf/*.perf.ts` and a few e2e assertions), which is acceptable.
- **Complexity:** `pnpm lint` passes. No new `eslint-disable` was added in the phase. Five `MVP baseline P2-T8` exceptions sit in files the phase touched (`ForecastPage.tsx`, `TotalsView.tsx`, `handlers/network.ts`, sample-data `forecast.ts` and `fixtures.ts`). The new API source stays at 8 or below. The totals handler arrow in `apps/web/src/mocks/handlers/network.ts:71` went up to 9 with the new ERR-VAL-02 branch, which is still under the limit.
- **Naming:** module and class names follow SDD Figure 6 and the traceability table: `ForecastModule`/`ForecastService.totals` (MOD-FC, API-10, API-19), `RiskModule`/`RiskService.network` (MOD-RISK, API-09), the `forecast/engine/` and `risk/engine/` folders (Appendix B), TBL-17 columns in `ForecastRepository`, and the `forecast_id`/`input_version` formats.
- **Engine purity:** `engine-purity.spec.ts` guards every `engine/` file (no NestJS, Prisma, clock, environment or random source). The binding tokens `FORECAST_ENGINE` and `RISK_SCORER` are exported on purpose, documented, and tested in the module specs.
- **Readability of the API-09 view:** `network-view.ts` is pure and split into small functions (`tankView`, `alertOf`, `problemOf`, `unavailableReason`, `kpisOf`), each with a JSDoc naming its FR, and is unit tested without a database.
- **Contracts:** `QueryId`, `excluded_count`, `status: z.literal('ok')`, the new FR-83 constants and `hasShortHistory`/`capSimilarStationsConfidence` in `rules.ts` each have one definition and are used. Removing `ERR-AI-01` and `manual_planning` left no references behind.
- **CLAUDE.md conventions:** every `.sort()` in the phase has a compare function. No raw hex or `dangerouslySetInnerHTML` in the web changes. The forecast page's ERR-DATA-01 branch reuses the existing `Panel`/`EmptyState` components and tokens.
- **Module edges:** the new edges `RiskModule` → `ResourcesModule` (through `latestVersion` only) and the read-only `PlanStatusRepository` are documented in `risk.module.ts` and `docs/sdd-deviations.md` (P5-T6), with no import cycle.
