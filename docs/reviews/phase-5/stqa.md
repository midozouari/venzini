# Software testing and quality assurance – Phase 5

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| nitpick | 5 | 23 Dec 2026 | b5083b9 |

| Metric | Value |
| ------ | ----- |
| Statements % | 96.44% (API, 1,953 of 2,025) |
| Branches % | 92.46% (API, 1,043 of 1,128) |
| Defects found | 7 (1 Medium, 6 Low) |

Scope: `git diff 97d7008...b5083b9` (111 files), judged against `docs/stqa-plan.md` (P4–P6: decision
tables, state transitions, BVA on the engines, MAPE; plus the P2 coverage gates). Source texts read from
`build/pdf-text/` (SDD 8.1–8.3, SRS 16.3 TC-AI-01 and TC-AI-01b). Security scanning (Phase 3) and
performance / full ZAP (Phase 8) are not judged here.

**How the gates were measured.** `pnpm test:cov` was run twice. The first run had 9 API test files fail
on `prisma migrate deploy` with P1002 "Timed out trying to acquire a postgres advisory lock" (another test
run was using the same database at the same time); no assertion failed. The second run passed: contracts
84 tests, sample-data 58, API 87 files with 1,557 passed and 1 todo, coverage thresholds met (exit 0). The
known check-seed problem did not show up. `pnpm lint` passed with no output (the `complexity: ['error', 10]`
rule is in `packages/config/eslint.config.js:71`; no `eslint-disable` in `apps/api`).

## Gates

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| Statements (API `src`) | ≥ 80% | 96.44% | pass |
| Branches (API `src`) | ≥ 70% | 92.46% | pass |
| Engine lines (`src/**/engine/**`) | ≥ 80% | 99.1% (315 of 318); Phase 5 engines 98.8% (250 of 253); lowest file `statistical-engine.ts` 92.59% | pass |
| Contracts (`stockout.ts`, ALG-09) | (engine lines) | contracts 95.25% statements, `stockout.ts` 100% | pass |
| Cyclomatic complexity | ≤ 10 per function | `pnpm lint` clean | pass |
| Duplication | < 3% | 0.12% in the phase's source (tidy, `code-quality.md`) | pass |
| TC-AI-01 MAPE | ≤ 15% | 8.86% (1,079 held-back days, `coverage/ai-evaluation.json`) | pass |
| TC-AI-01 bias | \|bias\| ≤ 5% | +2.92% | pass |
| TC-AI-01 80% band coverage | ≥ 75% | 84.06% | pass |
| Vulnerabilities | 0 critical / high | firewall's review (planned Phase 3 tooling) | n/a here |

## Techniques used

| Technique | Used? | Example test |
| --------- | ----- | ------------ |
| Equivalence partitioning | yes | `forecasts.e2e-spec.ts` "API-10 refusals (equivalence partitioning)": unknown station, unknown fuel, inactive station, fuel without a tank → 404; missing or malformed parameters → 400 |
| Boundary value analysis | yes | `alg03-risk-scorer.spec.ts` levels 999 / 1,000 / 3,000 / 3,001 L (23.98 / 24 / 72 / 72.02 h → high / medium / medium / low); `confidence.spec.ts` 1 vs 2 missing days of 28, 69 vs 70%; `factors.spec.ts` 29.9 vs 30 °C, 4 vs 5 holidays, 364 vs 365 days of history; `forecast.service.spec.ts` ref_date latest, latest + 1, latest − 364, latest − 365; `forecast-migration.e2e-spec.ts` CHECK at 69 / 70% |
| Decision tables | yes | `alg03-risk-scorer.spec.ts` "ALG-03 ranking (Eq. 16): decision table" (one case per key); `network-view.spec.ts` "missing data: never hide a danger (decision table per tank)"; API-10 / API-09 / API-19 access tables |
| State transitions | not applicable | Phase 5 adds no state machine: forecast rows are insert-only (NFR-13) and API-09 only reads the plan status. Expected again in Phase 6 (plans, SM-01/SM-02). |
| Use cases | yes | `uc-03-04-network-forecast.flow.e2e-spec.ts` (UC-03 → UC-04, steps 1–5) |
| Statement / branch coverage | yes | Istanbul thresholds in `apps/api/vitest.config.mts:75-79`, met (above) |
| Gray box (DB-aware API) | yes | `forecast-migration.e2e-spec.ts` (column, `NOT VALID` CHECK, `venzini_app` SELECT + INSERT only, on an empty and a pre-seeded database); `forecasts.e2e-spec.ts` (one stored row per input, also for 2 and 5 simultaneous requests; a sale after a past reference date changes nothing) |
| Forecast accuracy (MAPE, plan P4–P6) | yes | `test/ai/tc-ai-01-accuracy.spec.ts`, gated in `pnpm test` |

## Findings

### QA-P5-01 – TC-AI-01b "elsewhere the rule explains why not" can never fail

- **Severity:** Medium
- **Where:** `apps/api/test/ai/tc-ai-01b-robustness.spec.ts:117-128`
- **Evidence:**
  ```ts
  const newlyAbove =
    gaps(data, s) < GAP_DAYS_ABOVE_5_PCT && gaps(thinned, s) >= GAP_DAYS_ABOVE_5_PCT;
  if (newlyAbove) expect(after, name(s)).toBeLessThan(before);
  else if (after >= before) expect(newlyAbove, name(s)).toBe(false);
  ```
  The second assertion only runs in the `else` of `if (newlyAbove)`, where `newlyAbove` is always
  `false`. Also, `!newlyAbove` is the same as "at most 1 missing day after, or already above 5% before",
  so the explanation in the comment is true by construction. The 12 series whose confidence does not drop
  (`docs/ai-evaluation.md` lines 70–77, `docs/sdd-deviations.md` P5-T3 row on M) are never checked: not
  how many there are, not which ones, not ST001 Diesel's rise (74% → 75%), not that ST020 is held at 60%.
- **Why it matters:** SRS 16.3 TC-AI-01b expects "confidence lower" when 10% of the history is removed.
  The test claims to prove that every series that does not drop is explained by the 5% rule (Eq. 9) or the
  FR-83 cap, but half of the test cannot fail. A change that stops the drop for any series that already had
  2 or more missing days (for example a bug in the gap penalty) would still pass. This is a test that does
  not test what its name says.
- **Suggested fix:** Replace the `else if` with a check that the code does not already guarantee. For
  example, pin the result (28 of 40 drop, and the 12 named series), or for each series that does not drop
  assert one of: `gaps(thinned) ≤ 1`; `gaps(data) ≥ 2` and `after ≥ before − 1`; `baseline ===
  'similar_stations'` and `after === 60`.

### QA-P5-02 – TC-AI-01 judges the bound engine on inputs the test builds, not the API's input builder

- **Severity:** Low
- **Where:** `apps/api/test/ai/forecast-evaluation.ts:86` (calls `inputFor`,
  `apps/api/test/backtest/forecast-backtest.ts:111-150`); production input: `apps/api/src/forecast/forecast-input.ts:62-92`
- **Evidence:** `evaluate()` builds every input with the backtest's `inputFor`, which always passes every
  other station as `similarStations` (line 123) and `pastDeliveries: []` (line 148). The API's `buildInput`
  passes similar stations only for a short history (`forecast-input.ts:66-79`) and the real approved
  deliveries (`forecast-input.ts:90`). No test compares the two inputs or their forecasts for the same
  tank and date (no `inputFor`, `loadSampleData` or `StatisticalForecastEngine` in `test/api/`).
- **Why it matters:** The engine class is the one ForecastModule binds (checked at
  `tc-ai-01-accuracy.spec.ts:66-70`), and fc-stat-1.0.0 ignores these differences today (orders are
  neutral, P5-T1; similar stations are read only for a short history). A Phase 9 engine that reads
  `pastDeliveries`, or similar stations for every tank, would be scored on an input the API never gives it,
  so the TC-AI-01 gates (SDD 8.1) would not describe the forecasts users see. The API tests pin some API
  values (for example ST014 Petrol 95 litres at `forecasts.e2e-spec.ts:76`), but not against the
  evaluation harness.
- **Suggested fix:** Add a check that, for the seed and one reference date, `buildInput` (fed as
  ForecastService feeds it) and `inputFor` give equal engine results for all 40 series. Or build the
  evaluation inputs with `buildInput` from a `FuelData` made from the sample data.

### QA-P5-03 – The SC-08 reason test works out the expected hours the same way the code does

- **Severity:** Low
- **Where:** `apps/api/test/backtest/risk-scenarios.seed.spec.ts:104-111`
- **Evidence:**
  ```ts
  expect(highRiskReason(SC08.station, 'Petrol 95', level, t.hoursToStockout!)).toBe(
    `ST018 is high risk: current Petrol 95 stock covers ${Math.floor(t.hoursToStockout!)} hours of forecast demand.`,
  );
  ```
  `highRiskReason` itself uses `Math.floor(hours)` (`apps/api/src/risk/network-view.ts:37`), so the
  expected text uses the same calculation as the code it checks.
- **Why it matters:** TC-AI-06 / AI-16 (SC-08: "ST018 … 12 h … gets its reason"). The test cannot catch
  a wrong rounding or a wrong hours value in the sentence: a change to `Math.round` in both places, or
  hours of 13.9, still passes. It is only partly covered: the rounding rule has its own BVA table in
  `network-view.spec.ts:110-133`.
- **Suggested fix:** Expect the literal sentence with "covers 12 hours" (SC-08's pinned 12.03 h).

### QA-P5-04 – No test for API-10 / API-19 with no sales at all, or for an unexpected engine error

- **Severity:** Low
- **Where:** `apps/api/src/forecast/forecast.service.ts:110`, `:173`, `:331`
- **Evidence:** In the lcov report from `pnpm test:cov`, these branches were never taken: `BRDA:110,2,0,0`
  (`if (ref === null) throw dataUnavailable(tank.stationId)`), `BRDA:173,15,0,0`
  (`if (latest === null) throw dataUnavailable('the network')`) and `BRDA:331,30,0,0`
  (`if (!(error instanceof NoUsableSalesError)) throw error`). `forecasts.e2e-spec.ts:305-313` deletes
  only the Diesel sales, and `forecast-totals.e2e-spec.ts:201` also tests one fuel. The "no sales at all"
  case is tested only for API-09 (`network.e2e-spec.ts:439`).
- **Why it matters:** These are the P5-T4 error paths (422 ERR-DATA-01, `docs/sdd-deviations.md` P5-T4
  row). The API-19 message "Data unavailable for the network." is shown to users and is never checked, and
  nothing proves that an unexpected engine error becomes a 500 instead of an "excluded" station.
- **Suggested fix:** Add two API cases with `DELETE FROM sales_history` (API-10 → 422 "Data unavailable
  for ST014."; API-19 → 422 with the network wording). Add a unit test of `ForecastService` with an engine
  that throws a plain `Error`, and expect it to reject.

### QA-P5-05 – The binary-rounding correction of `shownHours` is never tested

- **Severity:** Low
- **Where:** `apps/api/src/risk/network-view.ts:16-22`; `apps/api/src/risk/network-view.spec.ts:94-107`
- **Evidence:** `if ((tenths + 1) / 10 <= hours) tenths += 1;` has its true branch untaken (lcov
  `BRDA:21,0,0,0`), although the table includes `[2.3, 2.3]`. The comment gives "2.3 × 10 = 22.999…" as
  the reason for the line. That cannot happen in this run: with 2.3 the branch would have been taken.
- **Why it matters:** P5-T6 row: "a shown value must never look safer than the data". The line exists to
  stop a tenth from being lost (the hours shown too low), and no test proves that it works or that it is
  needed. Its example is wrong, and the line may be dead code.
- **Suggested fix:** Find an input for which `Math.floor(h * 10)` really loses a tenth, and add it to the
  table. If no such double exists, remove the line and correct the comment.

### QA-P5-06 – TC-AI-01's rolling weekly origins are not recorded as a reading of SDD 8.2

- **Severity:** Low
- **Where:** `apps/api/test/ai/forecast-evaluation.ts:19-25, 73-110`; `docs/sdd-deviations.md` (no P5-T7 row)
- **Evidence:** SDD 8.2: "the last 28 days of history are hidden from the forecast for TC-AI-01 and used
  as 'actuals'". SRS 16.3: "Hold back last 28 days of sample history; forecast them". The evaluation makes
  4 weekly forecasts from 05, 12, 19 and 26 Oct, so weeks 2–4 use the held-back sales of 06–25 Oct as
  input. This is explained in `docs/ai-evaluation.md` ("Method"), but `docs/sdd-deviations.md` has no row
  for it.
- **Why it matters:** The engine forecasts only 7 days (FR-18), so a single 28-day forecast is not
  possible and rolling origins are a sound choice. But the gated numbers (MAPE 8.86%) are measured under a
  reading the SDD does not state, and `sdd-deviations.md` says that "everything not listed here follows
  the SDD".
- **Suggested fix:** Add a P5-T7 note row: "4 weekly forecasts, each seeing the sales up to its own
  reference date, because the horizon is 7 days".

### QA-P5-07 – The P5-T4 catalogue row does not list TPL-FC-30

- **Severity:** Low
- **Where:** `docs/sdd-deviations.md:54`; `packages/contracts/src/templates.ts:42`;
  `apps/api/src/forecast/forecast-explanations.ts:234-239`
- **Evidence:** The row says "new TPL-FC-10 to 29 so every factor has a true sentence in every case". The
  code also fills `TPL-FC-30` "This tank is empty: no fuel is left at {station}." for a level of 0 or less
  (added in P5-T4, prompt log Entry 96, tested at `forecast-explanations.spec.ts:241`).
- **Why it matters:** The deviation table is the list of approved changes to the ALG-08 catalogue (SDD
  5.9.8). A template that is in the code but missing from that list makes the record incomplete.
- **Suggested fix:** Change the row to "TPL-FC-10 to 30" and name the empty-tank case.

## Checked and found fine

- **TC-AI-01 metrics** (`forecast-evaluation.ts:134-151`, `forecast-backtest.ts:380-391`):
  - MAPE = mean |F − A| ÷ A, bias = Σ(F − A) ÷ ΣA and coverage = share of A in [low, high] with both
    bounds included. These match `docs/forecast-backtest.md` and SRS 16.3.
  - The thresholds (`GATES`, line 17) are 15 / 5 / 75 as SRS 16.3 states.
  - An empty result gives NaN, and `toBeLessThanOrEqual(15)` fails on NaN, so the gates cannot pass on no
    data.
  - `HELD_BACK_DAYS = 1079` is checked against the points and against the sales table counted separately
    (`expectedDays`), and each point is scored once. `actual > 0` is asserted, so MAPE never divides by 0.
  - The stored result (8.86% / +2.92% / 84.06%) matches `docs/ai-evaluation.md`.
- **TC-AI-01 can fail:**
  - The three gates are separate `it` blocks with real thresholds.
  - The break results in `docs/ai-evaluation.md:94-98` match the arithmetic: +10% litres on a +2.9% bias
    gives (1.029 × 1.1 − 1) = +13.2%.
  - The holiday break that the gates cannot see is stated openly, with the unit test that guards it
    (`demand.spec.ts:133`).
- **TC-AI-01 evaluates the bound engine:**
  - `boundEngineClass()` reads the `FORECAST_ENGINE` provider from ForecastModule's metadata, and throws
    if the binding is missing.
  - The engine is created from that class, and its `historyDays` limits the input.
  - `forecast.module.spec.ts` checks the binding itself.
- **No leak of held-back sales:** doubling or removing every sale after each reference date leaves all
  160 forecasts unchanged (`tc-ai-01-accuracy.spec.ts:90-105`). On the API side, `forecasts.e2e-spec.ts:282`
  shows that a later sale keeps the same `forecast_id`.
- **TC-AI-01b no weather and no events:**
  - The no-weather tests compare against the normal run (each series lower, weather named on 7 days,
    `missing_weather` reason).
  - The no-events tests check the same confidence on every day, and that the litres change exactly for the
    series with an event. Neither can pass trivially (`changed.length > 0`).
  - The 10% removal is seeded, removes exactly round(n ÷ 10) records per series, and is repeatable.
- **ALG-02 boundaries, both sides:**
  - 69 / 70% (`confidence.spec.ts:69-72`, `statistical-engine.spec.ts:75-80`, totals share
    `forecast-totals.spec.ts:22`, DB CHECK).
  - g > 5%: 1 of 28 (no penalty) and 2 of 28 (−10), unit and engine level.
  - 60% cap: 95 → 60 and 55 left alone.
  - 13 / 14 days of sales (FR-83), in the engine, the demand and the input builder.
  - Clamp at 0; cv = 0; zero litres; the SDD worked examples 87 / 75 / 67% and the band 3,568–4,474 L.
  - An exact g = 5% cannot happen with a 28-day window (k ÷ 28 ≠ 0.05), so `>` against `>=` cannot be
    observed. That is not a gap.
- **ALG-03 boundaries, both sides:**
  - Hours 23.98 / 24 / 72 / 72.02, tested on the exact value (the rounded value is 24.0 / 72.0).
  - Safety stock reached exactly (no need) and 1 L under it (need).
  - Refill with 99 / 100 / 199 L of free space; refill limited by the week's need and by the free space.
  - Empty tank, full tank, zero demand.
  - `stockout()`: exactly equal, 1 L more and 1 L less, 4,400 / 4,401 L at day 7, and a level ≤ 0.
  - SC-07 with the real engine and scorer: 24 h and 72 h exact (medium), 23.02 h high, 73.01 h low;
    SC-08 at 12.03 h.
  - Ranking: one decision-table case per key of Eq. 16, null hours and null distance sort last, and the
    order of the input does not change the result.
- **TPL-RISK-H boundaries:** level 0 and −5 (empty), 0.04 and 0.999 h (under 1 hour), 1 and 1.99 h (1 hour),
  2 h, 23.98 h → 23 (`network-view.spec.ts:110-133`). `shownHours` 23.98 → 23.9 and 24 → 24.
- **Engine purity and determinism:** `engine-purity.spec.ts` covers every engine file, includes a self-test
  that each rule catches its case, and ignores comments. NFR-13 is checked on all 40 seeded series. The
  constants are pinned and frozen (`fc-stat.params.spec.ts`).
- **The reusable engine rules** (`src/testing/forecast-engine-rules.ts`) run on every engine unit result and
  on all 40 seeded series. They check horizon, whole values, band order, overall = minimum, BR-27, FR-83
  and reason order. They import the BR-27 / FR-83 constants from `@venzini/contracts`, as the engine does;
  the 69 / 70 and 13 / 14 cases above pin the values themselves.
- **Every Phase 5 row of `docs/sdd-deviations.md` was checked against the code.** Only QA-P5-07 differs.
  - **P5-T1:**
    - No `Math.random` and no `FORECAST_SEED` in `src`.
    - The orders factor is neutral and not missing.
    - The default reference date is `latestSalesDate()` in API-09, API-10 and API-19.
    - The stored level is used as the level at the start of day 1.
    - `carriedOver` is always false.
    - A station is ranked only when a tank needs fuel and its refill is above 0.
  - **P5-T2:**
    - Weather table ≥ 30 °C → 1.04 and rain → 0.95.
    - Holiday factor estimated, clamped to 0.80–1.25, at least 5 holidays.
    - Holidays left out of the baseline and of the 28-day fallback.
    - Similar stations need 14 of 28 days, same region first, then the network, else NoUsableSalesError.
    - No season factor with less than 365 days; 393 days read.
    - Ramadan rows are not holidays.
  - **P5-T3:**
    - Pooled cv over (N − W), holidays and days without sales left out.
    - sigma × sqrt(1 + 1/n) with no growth per day.
    - Fallbacks: the 28-day cv, then cv = 1.
    - Similar stations: sqrt(a² + b²), with b = 0 for one peer.
    - M counts weather only; band bounds are whole litres with low ≥ 0.
  - **P5-T4:**
    - ref_date window of 364 days.
    - 422 ERR-DATA-01.
    - `uncertain_reason` CHECK `NOT VALID`, with SELECT and INSERT only for `venzini_app`.
    - The `forecast_id` and `input_version` formats.
    - `excluded_count` and the null group for the manager only.
    - The tank level factor only for the default date.
  - **P5-T5:** SC-07 and SC-08 levels pinned and tested.
  - **P5-T6:**
    - ResourcesModule and PlanStatusRepository are used.
    - Catalogue tpl-1.3.0 with H / H1 / H0 / HE.
    - Partial data keeps the known risk.
    - Hours are rounded down to 0.1 h.
    - `as_of` is the oldest reading.
- **Use case and gray box:**
  - The UC-03 → UC-04 flow checks that level, hours, risk and litres agree across API-09, API-10 and
    API-19.
  - The migration test runs on an empty and on a pre-seeded schema with the real `prisma migrate deploy`.
  - The concurrency tests (2 and 5 parallel requests) assert one stored row.
- **TC-AI-04b / 04c:**
  - Every sentence matches exactly one template, and every blank comes from the input or the result: 40
    series at 02 Nov, plus 52 earlier Mondays.
  - TC-AI-04c counts 0 unexplained forecasts, high-risk tanks and data gaps.
  - The FR-27 part for medium and low risk is an honest `it.todo` (Phase 6).
- **Planned, not judged here:** state-transition tests for plans (Phase 6), k6 / full ZAP (Phase 8),
  defect density by module (tracked as GitHub issues).
