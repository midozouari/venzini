# AI evaluation: forecast, risk and routing

The SRS 16.3 AI tests for the Phase 5 components, AIC-01 forecasting and AIC-02 risk (P5-T7), for AIC-03, the route planner (P6-T4), and for the whole system over 28 days (TC-AI-05, last section).

> **The data is generated** (`packages/sample-data`, seed 42). These results prove that the evaluation pipeline works and that the engine keeps its rules. They do not measure real-world accuracy, which only real sales can show (Phase 9).

## Method

- **Engine judged:** the class `ForecastModule` binds to `FORECAST_ENGINE`, read from the module's metadata. Since P9-T5 that is `fc-auto-1.0.0`, which uses the formula `fc-stat-1.0.0` or the trained model `fc-ml-1.0.0` for each station and fuel. The inputs come from the production `buildInput`, deliveries included.
- **Held-back period (TC-AI-01, SDD 8.2):** 06 Oct to 02 Nov 2026, all 40 station–fuel series, as 4 weekly forecasts. Their reference dates are 05, 12, 19 and 26 Oct.
  - Each forecast uses only the sales up to its own reference date.
  - A test proves it: doubling or removing every sale after the reference date leaves all 160 forecasts unchanged.
- **Days scored:** every held-back sales record, 1,079 days. The test checks this number against the sales table, so it cannot pass on missing data.
  - The P5-T2 backtest scored 1,072 of these days. It also needed a same-weekday value from the week before, so it skipped ST020 Petrol 95's first week of sales (24–30 Oct).
- **Metrics** (the definitions of `docs/forecast-backtest.md`):
  - MAPE = mean of |forecast − actual| ÷ actual.
  - Bias = Σ(forecast − actual) ÷ Σ actual (positive = forecasts too high).
  - Coverage = the share of actual sales inside the 80% band, bounds included.
- **Where:**
  - The gated tests are in `apps/api/test/ai/` (SDD 8.1) and run in `pnpm test`, so CI fails when a gate breaks.
  - The report without gates: `pnpm --filter @venzini/api eval:forecast`.
  - The CI run summary shows MAPE, bias and coverage next to the coverage gates.

## Results

### TC-AI-01 accuracy (gated)

| Measure | Result | Gate | |
| --- | ---: | ---: | --- |
| MAPE | 8.8% | ≤ 15% | pass |
| Bias | +2.8% | \|bias\| ≤ 5% | pass |
| 80% band coverage | 83.7% | ≥ 75% | pass |

### Without a gate

| Group | Days | MAPE | Bias | Coverage |
| --- | ---: | ---: | ---: | ---: |
| Diesel | 548 | 8.6% | +2.6% | 86.1% |
| Petrol 95 | 531 | 9.0% | +3.0% | 81.2% |
| Tunis Centre | 378 | 8.2% | +2.5% | 83.1% |
| Tunis North | 332 | 9.0% | +3.1% | 84.9% |
| Tunis South | 369 | 9.3% | +2.8% | 83.2% |
| Week 1 (06–12 Oct) | 268 | 9.9% | +5.4% | 82.8% |
| Week 2 | 264 | 8.1% | +1.6% | 81.8% |
| Week 3 | 272 | 9.4% | +4.6% | 83.8% |
| Week 4 (27 Oct – 02 Nov) | 275 | 7.8% | −0.5% | 86.2% |

**The 5 worst series by MAPE:**

| Series | MAPE | Bias | Coverage |
| --- | ---: | ---: | ---: |
| ST010 Petrol 95 | 15.7% | +8.6% | 78.6% |
| ST004 Diesel | 14.2% | +2.7% | 82.1% |
| ST006 Diesel | 14.2% | +4.7% | 81.5% |
| ST014 Petrol 95 | 12.7% | +5.7% | 78.6% |
| ST015 Diesel | 12.7% | +3.8% | 80.8% |

Each worst series has only 26–28 days, so one series can sit above the network gate while the network passes.

**With no weather** (every target day without weather): MAPE 9.3%, bias +3.4%, coverage 82.2%. The normal run uses the recorded weather as if it had been forecast, which flatters it. Removing the weather costs 0.5 points of MAPE.

### TC-AI-01b robustness (gated), reference date 02 Nov 2026

| Missing input | Forecast produced | Confidence | Named |
| --- | --- | --- | --- |
| No weather | 40 of 40 | lower for all 40, by 4 to 12 points | weather missing on all 7 days; `missing_weather` reason on all 40 (all uncertain) |
| 10% of the sales history (seed 42) | 40 of 40 | lower for 28 of 40 | the missing days of the last 28 on all 40; `missing_sales_days` whenever more than 5% are missing |
| No events | 40 of 40 | unchanged (by design) | nothing to name: a day without an event row has no event |

**Where confidence does not drop with 10% removed (12 series)**, the engine's 5% rule explains it:

- **At most 1 day missing of the last 28 (7 series):**
  - ST001 Diesel (74% → 75%), ST003 Diesel, ST004 Diesel, ST007 Diesel, ST008 Petrol 95, ST011 Diesel and ST016 Diesel.
  - 1 of 28 days is 3.6%, under the 5% rule, so no penalty applies.
  - ST001 Diesel gains 1 point: the pooled cv is computed from slightly different days.
- **Already above 5% before the removal (4 series):** ST012 Diesel, ST013 Petrol 95, ST015 Diesel and ST019 Petrol 95. The 10-point penalty is applied once, not once per missing day.
- **ST020 Petrol 95:** a similar-stations forecast, held at the 60% cap (FR-83) before and after.

**No events:** the SRS expects lower confidence. Since P5-T3 a day without an event row means "no event", so confidence stays the same and only the litres of the two regions that had an event that week change (`docs/sdd-deviations.md`, P5-T3 row on M).

### The formula, the trained model and the engine that chooses (P9-T5)

Both engines and the chooser forecast the same days, from the production `buildInput`. The model needs 28 days in a row with sales, so it can forecast only a part of the days. Run it again: `pnpm --filter @venzini/api eval:engines 52`; its output is saved in [engines-52-weeks.md](evaluation-results/engines-52-weeks.md).

**One year, 52 weekly forecasts of the 40 tanks:**

| Forecast | Days | MAPE | Bias | Coverage |
| --- | ---: | ---: | ---: | ---: |
| Formula alone, every day | 14,015 | 8.46% | −0.69% | 82.9% |
| Formula alone, the days the model can forecast | 9,711 | 8.37% | −0.75% | 83.0% |
| Model alone, the same days | 9,711 | 8.83% | +0.49% | **62.3%** |
| **Chooser, every day** | 14,015 | **8.46%** | −0.66% | **82.8%** |

**The 4 held-back weeks of TC-AI-01:**

| Forecast | Days | MAPE | Bias | Coverage |
| --- | ---: | ---: | ---: | ---: |
| Formula alone, every day | 1,079 | 8.86% | +2.92% | 84.1% |
| Formula alone, the days the model can forecast | 691 | 8.71% | +2.88% | 83.5% |
| Model alone, the same days | 691 | 9.36% | +2.41% | **62.8%** |
| **Chooser, every day** | 1,079 | **8.82%** | +2.76% | **83.7%** |

- **How many tanks use the model:** 49 of the 2,080 weekly choices of the year. On 02 Nov 2026, **1 tank of 40: ST014 Petrol 95** (last 56 days: formula 13.0%, model 10.0%).
- **Why the formula stays**, over the year: fewer than 84 days in a row with sales (737), the model not at least 10% better (621), a day without sales in the last 28 (621), a short history (52).
- **Where the model was chosen** (340 days): the formula has 8.92% and the model 8.87%, so on this data the choice wins almost nothing. On these same 340 days the range made wider for each tank holds 79.4% of the sales, against 59.4% for the saved range of the model.
- **Speed:** the first network overview of a new day went from 315 to 423 ms (it makes and stores the 40 forecasts), a repeated one from 89 to 99 ms (`pnpm --filter @venzini/api perf:network`, before and after P9-T5). If all 40 tanks had a full history, the first one would take about 0.5 s more: an estimate, no script measures it.
- **Why the model does not win here:** the sample data is generated with a weekly pattern and factors that look like the formula, and its days are noisier than the sum of many stations that the model learned from.

**Proof with real data: the finished TypeScript engine on the UK sales of 2026** (352 series, one reference day a week, 93,632 days; `ml/results/engine-steps.json`, `ml/results/charts/35_engine_that_chooses.png`). Run once, after the engine was saved in git; nothing was changed afterwards.

| Forecast | MAPE | Bias | Coverage | Series under 70% coverage |
| --- | ---: | ---: | ---: | ---: |
| Formula alone | 7.47% | −3.13% | 75.8% | not measured |
| Model alone, saved range | 4.77% | −0.21% | 79.5% | 37 of 352 |
| **Chooser, range of each series** | **4.89%** | −0.34% | **83.1%** | **0 of 352** |

The chooser used the model for 94% of the forecasts. It is 0.12 points behind the model alone: in the 6% where it kept the formula, the model would have been better (6.2% against 8.2%). This is the price of the safety rule.

### Other AI tests

| Test | Phase 5 check | Where |
| --- | --- | --- |
| TC-AI-02 | SC-07: 23, 24, 72 and 73 h give high, medium, medium and low with the real engine and scorer, 100% correct. 69% is uncertain, 70% is not. | `test/backtest/risk-scenarios.seed.spec.ts`, `statistical-engine.spec.ts` |
| TC-AI-04 | Phase 7: every possible reorder and move of 20 plans, the base set of SC-05 among them. The risks shown, with their severity, are exactly those of Equations 30 to 34, worked out a second time in the test: precision and recall 100% for each of the seven types, and no risk on the edits without one. In the base set no single edit gives RISK-02 or RISK-03; they come from the other plans. | `test/ai/edited-plans.spec.ts` |
| TC-AI-04b | Every number, name and date in each forecast sentence, at 02 Nov and on 52 earlier Mondays, and in each alert sentence, comes from the data, and so does each stop, unserved and notes sentence of the seeded 03 Nov plan (P6-T5). | `test/backtest/forecast-sentences.seed.spec.ts`, `test/api/network.e2e-spec.ts`, `test/backtest/plan-sentences.seed.spec.ts` |
| TC-AI-04c | 0 of the 40 forecasts without an explanation; 0 high-risk tanks without a reason; 0 tanks without data and without a reason; 0 stops and 0 unserved fuels of a generated plan without a reason. | `test/api/tc-ai-04c-coverage.e2e-spec.ts` |
| TC-AI-06 | SC-08: remote, low-volume ST018 is high risk at 12 h, ranks ahead of every medium- and low-risk station and gets its reason. | `test/backtest/risk-scenarios.seed.spec.ts` |

### Do the gates catch a broken engine?

Three breaks, one at a time, each with all the unit tests of the API.

**With the engine of the release, `fc-auto-1.0.0`** (31 December 2026, in copies of the code outside the repository; 1,420 tests, none fails without a break):

| Break | TC-AI-01 result | Tests that failed |
| --- | --- | --- |
| Litres of the formula +10% (`demand.ts`) | MAPE 13.6%, bias +10.0%, coverage 66.0%: **2 of 3 gates fail; the MAPE gate passes** | 23: the 2 gates, TC-AI-02 (SC-07, 2 tests), TC-AI-03, TC-AI-06 (SC-08, 2 tests), 10 ALG-01 unit tests, 4 engine tests, 1 of the choice, 1 of the validator |
| Band of the formula half as wide (`confidence.ts`) | coverage 55.0%: **the coverage gate fails** (MAPE and bias unchanged) | 7: the coverage gate, 3 band unit tests, 3 engine tests |
| Holidays back in the baseline (`demand.ts`) | MAPE 8.8%, bias +2.7%, coverage 83.6%: **no gate fails** | 4: the ALG-01 unit test "leaves a past holiday out of the weekday baseline", TC-AI-02 (SC-07, 2 tests), 1 of the validator |

- **Why the MAPE gate no longer sees the +10%:** when the formula becomes worse, the engine takes the trained model for more tanks. That is good for the user, but it hides a part of the fault. The bias and coverage gates and 21 other tests still catch it.
- **The holiday break is caught by no gate, as before:** the unit test and the pinned levels of SC-07 catch it.

**With the engine before Phase 9, `fc-stat-1.0.0`** (23 December 2026, 637 tests). `git diff` of `src/forecast/engine` was clean afterwards.

| Break | TC-AI-01 result | Tests that failed |
| --- | --- | --- |
| Litres +10% (`demand.ts`) | MAPE 15.3%, bias +13.2%, coverage 61.6%: **all 3 gates fail** | 20: the 3 gates, TC-AI-02 (SC-07, 2 tests), TC-AI-06 (SC-08 12 h), 11 ALG-01 unit tests, 3 engine tests |
| Band half as wide (`confidence.ts`) | coverage 54.5%: **the coverage gate fails** (MAPE and bias unchanged) | 7: the coverage gate, 3 band unit tests, 3 engine tests |
| Holidays back in the baseline (`demand.ts`) | MAPE 8.8%, bias +2.7%, coverage 84.0%: **no gate fails** | 3: the ALG-01 unit test "leaves a past holiday out of the weekday baseline", TC-AI-02 (SC-07, 2 tests) |

**TC-AI-01 cannot see the holiday break.** The 4 held-back weeks contain few holidays, and their baselines barely move. The P5-T2 backtest measured this effect over a year: on holidays, MAPE was 9.7% with them left out of the baseline (version C), against 31.7% for the plain SDD formula (version B). The rule is guarded by its unit test and by the pinned SC-07 levels.

## Limits

- **Generated data.** The generator's weekly pattern, events and calendar have the model's own shape (see "What flatters these numbers" in `docs/forecast-backtest.md`).
- **Weather is known exactly.** The recorded weather is used as if it had been forecast. The no-weather row shows the other extreme.
- **One held-back period of 4 weeks** (1,079 days). The weekly bias ranges from −0.5% to +5.4%, so a different 4 weeks could give a different overall bias.
- **The gates cannot see a holiday break.** Putting holidays back in the weekday baseline passes all three gates (MAPE 8.8%, bias +2.7%, coverage 83.6%; 84.0% with `fc-stat-1.0.0`), because the 4 held-back weeks have too few holidays. The rule is covered by its ALG-01 unit test and the SC-07 tests, not by TC-AI-01. The gates stay as they are.
- **Holiday eves stay too low.** They are not modelled (a known limitation from P5-T2).
- **TC-AI-04c covers all of FR-27 since P6-T5.** API-09 gives a reason only for high-risk tanks; every station in the plan, medium and low included, has its own in `stop.reason`.
- **TC-AI-01b no events:** confidence does not drop, by design (above).
- **TC-AI-01b 10% removed:** confidence does not drop in 12 of 40 series, for the three reasons above (`docs/sdd-deviations.md`).

## Routing (Phase 6, P6-T4)

The SRS 16.3 tests of AIC-03, the route planner (ALG-04): cheapest-insertion construction, then the local search. The result of a plan is Equation 23, compared key by key, lower is better: (1) projected stockouts, (2) priority left unserved, (3) cost.

- **Where:** `apps/api/test/ai/tc-ai-03-constraints.spec.ts` and `tc-ai-03b-optimality.spec.ts`, in `pnpm test`. The tables below: `pnpm --filter @venzini/api eval:routing`. Speed: `pnpm --filter @venzini/api perf:routing`.
- **Judged independently:** the violations come from the PlanValidator, the keys from `test/ai/result-objective.ts` and the optimum from an exhaustive search. None of them calls the planner's code; they share only the time and cost arithmetic.

### TC-AI-03 hard rules (gated)

100 generated plans, 25 per scenario, each with its own levels, stock, availability and windows. One more was stopped by ERR-PLAN-01 (no resources) and is not a plan.

| Measure | Construction alone | With the local search |
| --- | ---: | ---: |
| Violations found by the validator (gate: 0) | 0 | **0** |
| Stations served | 1,196 | 1,282 |
| Projected stockouts | 409 | 309 |

Against its own construction, the final plan is better in 94 plans (66 by fewer stockouts, 19 by less priority left unserved, 9 by cost only), equal in 6 and **worse in 0** (gate: 0). No search used more than 22,398 evaluations.

### The four scenarios

| Scenario | Plan | Served | Trips | km | Cost | Stockouts | Priority left | Evaluations |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| SC-01 | construction | 19 of 19 | 7 | 198.90 | $140.651 | 0 | 0 | 87 |
| SC-01 | search | 19 of 19 | 8 | 174.27 | $121.345 | 0 | 0 | 16,736 |
| SC-02 | construction | 16 of 19 | 6 | 170.09 | $117.021 | 0 | 22 | 75 |
| SC-02 | search | 18 of 19 | 6 | 182.53 | $124.966 | 0 | 13 | 15,331 |
| SC-03c | construction | 19 of 19 | 6 | 289.80 | $193.759 | 0 | 0 | 137 |
| SC-03c | search | 19 of 19 | 7 | 226.01 | $148.405 | 0 | 0 | 11,482 |
| SC-04 | construction | 19 of 19 | 7 | 234.35 | $166.953 | 0 | 0 | 87 |
| SC-04 | search | 19 of 19 | 8 | 208.70 | $144.951 | 0 | 0 | 16,252 |

SC-02 costs more after the search because it serves 2 more stations: serving comes before cost. Every search ended by itself (limit: 200,000 evaluations, no time limit reached).

### TC-AI-03b distance to the optimum (gated)

10 generated instances (1 warehouse, 1 or 2 tankers, 6 to 8 stations). Gate: stockouts and priority left equal to the optimum, cost at most 5% above. "Two moves" is the first version of the search, with 2-opt and relocate only: 4 of 10 passed, and the whole-trip move and the shake were added because of it (`docs/sdd-deviations.md`, P6-T4). Each pair is plan / optimum.

| Instance | Kind | Stations / tankers | Two moves: stockouts | Priority left | Cost | Gap | Pass | Final search: stockouts | Priority left | Cost | Optimum | Gap | Pass, 4 seeds |
| ---: | --- | --- | --- | --- | ---: | ---: | --- | --- | --- | ---: | ---: | ---: | --- |
| 0 | plain | 6 / 1 | 0 / 0 | 0 / 0 | $125.426 | 3.58% | yes | 0 / 0 | 0 / 0 | $121.090 | $121.090 | 0.00% | 4 of 4 |
| 1 | tight windows | 8 / 2 | 1 / 1 | 0 / 0 | $160.053 | 26.13% | **no** | 1 / 1 | 0 / 0 | $128.848 | $126.899 | 1.54% | 4 of 4 |
| 2 | second trip | 6 / 1 | 0 / 0 | 0 / 0 | $120.172 | 3.84% | yes | 0 / 0 | 0 / 0 | $115.723 | $115.723 | 0.00% | 4 of 4 |
| 3 | plain | 8 / 2 | 0 / 0 | 0 / 0 | $132.603 | 9.89% | **no** | 0 / 0 | 0 / 0 | $120.669 | $120.669 | 0.00% | 4 of 4 |
| 4 | tight windows | 8 / 1 | 1 / 1 | 5 / 0 | $225.309 | −8.59% | **no** | 1 / 1 | 0 / 0 | $246.482 | $246.482 | 0.00% | 4 of 4 |
| 5 | second trip | 6 / 1 | 2 / 1 | 0 / 0 | $179.370 | −3.08% | **no** | 1 / 1 | 0 / 0 | $185.076 | $185.076 | 0.00% | 4 of 4 |
| 6 | plain | 7 / 1 | 0 / 0 | 0 / 0 | $153.615 | 5.71% | **no** | 0 / 0 | 0 / 0 | $145.322 | $145.322 | 0.00% | 4 of 4 |
| 7 | tight windows | 8 / 2 | 0 / 0 | 0 / 0 | $190.749 | 25.60% | **no** | 0 / 0 | 0 / 0 | $151.865 | $151.865 | 0.00% | 4 of 4 |
| 8 | second trip | 8 / 1 | 0 / 0 | 0 / 0 | $247.972 | 0.43% | yes | 0 / 0 | 0 / 0 | $247.972 | $246.921 | 0.43% | 4 of 4 |
| 9 | plain | 6 / 2 | 0 / 0 | 0 / 0 | $160.370 | 0.55% | yes | 0 / 0 | 0 / 0 | $159.492 | $159.492 | 0.00% | 4 of 4 |

**Result: 10 of 10, with each of the 4 seeds** (42, 1, 2 and 3; the table shows seed 42, the default).

### 20 new instances (no gate)

*Without the exchange move, which was added later because of instances 14 and 17.* The search was improved while looking at the 10 instances above, so they no longer prove that it works on others. These 20 instances of the same three kinds come from another generator seed. They were run once, after the algorithm was final, and nothing was changed afterwards.

| Instance | Kind | Stations | Tankers | Stockouts plan / optimum | Priority left plan / optimum | Cost plan | Cost optimum | Gap | Within the gate |
| ---: | --- | ---: | ---: | --- | --- | ---: | ---: | ---: | --- |
| 0 | plain | 6 | 1 | 0 / 0 | 0 / 0 | $139.490 | $139.490 | 0.00% | yes |
| 1 | tight windows | 6 | 2 | 0 / 0 | 0 / 0 | $85.335 | $85.335 | 0.00% | yes |
| 2 | second trip | 8 | 1 | 0 / 0 | 0 / 0 | $175.460 | $175.460 | 0.00% | yes |
| 3 | plain | 8 | 2 | 0 / 0 | 0 / 0 | $162.900 | $162.900 | 0.00% | yes |
| 4 | tight windows | 8 | 1 | 0 / 0 | 0 / 0 | $164.873 | $164.873 | 0.00% | yes |
| 5 | second trip | 6 | 1 | 0 / 0 | 0 / 0 | $95.541 | $95.541 | 0.00% | yes |
| 6 | plain | 7 | 1 | 0 / 0 | 0 / 0 | $154.932 | $154.932 | 0.00% | yes |
| 7 | tight windows | 6 | 2 | 0 / 0 | 0 / 0 | $119.255 | $119.255 | 0.00% | yes |
| 8 | second trip | 7 | 1 | 0 / 0 | 0 / 0 | $163.550 | $163.550 | 0.00% | yes |
| 9 | plain | 7 | 2 | 0 / 0 | 0 / 0 | $138.521 | $138.521 | 0.00% | yes |
| 10 | tight windows | 5 | 1 | 1 / 1 | 2 / 2 | $108.209 | $108.209 | 0.00% | yes |
| 11 | second trip | 8 | 1 | 0 / 0 | 0 / 0 | $197.505 | $197.505 | 0.00% | yes |
| 12 | plain | 5 | 1 | 0 / 0 | 0 / 0 | $134.829 | $134.829 | 0.00% | yes |
| 13 | tight windows | 7 | 2 | 1 / 1 | 0 / 0 | $134.982 | $134.982 | 0.00% | yes |
| 14 | second trip | 7 | 1 | 0 / 0 | 0 / 0 | $214.004 | $202.852 | 5.50% | **no** |
| 15 | plain | 7 | 2 | 0 / 0 | 0 / 0 | $102.577 | $102.577 | 0.00% | yes |
| 16 | tight windows | 6 | 1 | 0 / 0 | 0 / 0 | $133.233 | $133.233 | 0.00% | yes |
| 17 | second trip | 8 | 1 | 0 / 0 | 0 / 0 | $188.940 | $127.993 | 47.62% | **no** |
| 18 | plain | 5 | 1 | 0 / 0 | 0 / 0 | $146.087 | $146.087 | 0.00% | yes |
| 19 | tight windows | 8 | 2 | 0 / 0 | 0 / 0 | $138.366 | $138.366 | 0.00% | yes |

**Result: 18 of 20 within the gate, 18 of 20 exactly optimal.** The two others serve every station without a stockout, but cost 5.50% (instance 14) and **47.62%** (instance 17) more than the optimum. Both need a second trip. The most likely cause is the same: the two trips are nearly full, so no station fits on the other trip, the optimum differs only by stations exchanged between the trips and their order, and the search has no move that exchanges two served stations. That move was left out because it brought nothing on the 10 instances (`docs/backlog.md`).

### The exchange move (P6-T4, Build 2b)

After the results above, a fourth move was added: **exchange**, two served stations of two trips of one warehouse change places. Everything above was measured without it. Everything below compares the same search without and with it. The construction does not change.

**The decision rule was fixed before the run, and two of its four conditions failed.** The move was to be kept only if all four held:

| Condition | Without | With | Result |
| --- | ---: | ---: | --- |
| The 10 instances of TC-AI-03b pass with each of 4 seeds | 40 of 40 | 39 of 40 | **failed**: instance 3 with seed 2 costs 6.98% above the optimum (limit 5%) |
| Known instance 17 improves | 47.62% | 0.00% | held |
| TC-AI-03: no more stockouts | 309 | 309 | held |
| TC-AI-03: no fewer stations served | 1,282 | 1,281 | **failed**: one station fewer |

**The move was kept all the same.** This was decided after the two failures, by looking at more seeds, so it is a judgement and not a passed test. The reasons:

- **More seeds on the 10 instances.** With 24 seeds (42 and 1 to 23), 236 of 240 pass without the move and **239 of 240** with it. Without it, instance 3 also fails, at the same 6.98%, with seeds 8, 13 and 23, and instance 7 with seed 11 (7.75%): the 4 seeds happened to miss them.
- **More seeds on TC-AI-03.** Over the 400 plans below, Equation 23 is better in 140, equal in 217 and worse in 43.
- **The number of stations served is not part of Equation 23.** Its second key is the priority of the stations left unserved, so one station of high priority can count more than two of low priority. That key improves with each of the 4 seeds.

| Seed | Served | Stockouts | Priority left | Total cost | Equation 23: better / equal / worse |
| ---: | --- | --- | --- | --- | --- |
| 42 | 1,282 → 1,281 | 309 → 309 | 5,312 → 5,279 | $11,757.767 → $11,389.253 | 36 / 52 / 12 |
| 1 | 1,279 → 1,278 | 309 → 308 | 5,336 → 5,302 | $11,791.844 → $11,207.507 | 38 / 53 / 9 |
| 2 | 1,276 → 1,279 | 308 → 309 | 5,299 → 5,289 | $11,807.623 → $11,300.518 | 32 / 56 / 12 |
| 3 | 1,273 → 1,279 | 307 → 306 | 5,384 → 5,290 | $11,623.154 → $11,441.572 | 34 / 56 / 10 |

These two comparisons can be repeated: `pnpm --filter @venzini/api eval:routing seeds-small` and `eval:routing seeds-tc-ai-03`. They do not run by default.

**TC-AI-03 with the exchange (seed 42):** 100 plans, **0 violations**, better than the construction in 96 (65 by fewer stockouts, 19 by less priority left unserved, 12 by cost only), equal in 4 and **worse in 0**. No search used more than 23,403 evaluations.

**The four scenarios.** Stations served, trips, stockouts and priority left are the same without and with the move.

| Scenario | km | Cost | Evaluations |
| --- | --- | --- | --- |
| SC-01 | 174.27 → 174.27 | $121.345 → $121.345 | 16,736 → 15,411 |
| SC-02 | 182.53 → 179.35 | $124.966 → $123.032 | 15,331 → 15,384 |
| SC-03c | 226.01 → 212.75 | $148.405 → $139.335 | 11,482 → 19,445 |
| SC-04 | 208.70 → 208.70 | $144.951 → $144.951 | 16,252 → 15,610 |

**The 10 instances of TC-AI-03b (gated).** The automated gate is unchanged: seed 42, and **all 10 pass**. With seed 42, instances 1 (1.54%) and 8 (0.43%) are now optimal, instance 9 goes from 0.00% to 0.27%, and the others stay optimal. With the 4 seeds: **39 of 40**.

**The 20 instances of the section above are now known cases:** the move was added because of two of them, so they no longer prove that it works on others. 20 of 20 are within the gate and exactly optimal: instance 14 from 5.50% to 0.00%, instance 17 from 47.62% to 0.00%.

#### 20 new instances for the exchange move (no gate)

The same three kinds, from a third generator seed. They were run once, after the decision above, with the final search; nothing was changed afterwards.

| Instance | Kind | Stations | Tankers | Stockouts plan / optimum | Priority left plan / optimum | Cost optimum | Cost without | Gap without | Cost with | Gap with | Within the gate, with |
| ---: | --- | ---: | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 0 | plain | 8 | 1 | 0 / 0 | 0 / 0 | $175.274 | $175.274 | 0.00% | $175.274 | 0.00% | yes |
| 1 | tight windows | 6 | 2 | 1 / 1 | 0 / 0 | $98.513 | $98.513 | 0.00% | $99.841 | 1.35% | yes |
| 2 | second trip | 8 | 1 | 0 / 0 | 0 / 0 | $183.068 | $191.966 | 4.86% | $183.068 | 0.00% | yes |
| 3 | plain | 5 | 2 | 0 / 0 | 0 / 0 | $66.536 | $66.536 | 0.00% | $66.536 | 0.00% | yes |
| 4 | tight windows | 5 | 1 | 1 / 1 | 0 / 0 | $127.401 | $127.401 | 0.00% | $127.401 | 0.00% | yes |
| 5 | second trip | 6 | 1 | 0 / 0 | 0 / 0 | $152.405 | $152.405 | 0.00% | $152.405 | 0.00% | yes |
| 6 | plain | 5 | 1 | 1 / 1 | 0 / 0 | $103.727 | $103.727 | 0.00% | $103.727 | 0.00% | yes |
| 7 | tight windows | 7 | 2 | 0 / 0 | 0 / 0 | $129.880 | $129.880 | 0.00% | $129.880 | 0.00% | yes |
| 8 | second trip | 7 | 1 | 0 / 0 | 0 / 0 | $148.767 | $148.767 | 0.00% | $148.767 | 0.00% | yes |
| 9 | plain | 6 | 2 | 0 / 0 | 0 / 0 | $108.716 | $108.716 | 0.00% | $108.716 | 0.00% | yes |
| 10 | tight windows | 8 | 1 | 1 / 1 | 0 / 0 | $190.197 | $190.197 | 0.00% | $190.197 | 0.00% | yes |
| 11 | second trip | 7 | 1 | 0 / 0 | 0 / 0 | $168.132 | $181.326 | **7.85%** | $168.132 | 0.00% | yes |
| 12 | plain | 6 | 1 | 0 / 0 | 0 / 0 | $117.612 | $117.612 | 0.00% | $117.612 | 0.00% | yes |
| 13 | tight windows | 6 | 2 | 0 / 0 | 0 / 0 | $139.625 | $142.152 | 1.81% | $139.625 | 0.00% | yes |
| 14 | second trip | 6 | 1 | 0 / 0 | 0 / 0 | $175.148 | $175.148 | 0.00% | $175.148 | 0.00% | yes |
| 15 | plain | 7 | 2 | 0 / 0 | 0 / 0 | $143.452 | $143.452 | 0.00% | $143.452 | 0.00% | yes |
| 16 | tight windows | 5 | 1 | 0 / 0 | 0 / 0 | $139.530 | $139.530 | 0.00% | $139.530 | 0.00% | yes |
| 17 | second trip | 7 | 1 | 0 / 0 | 0 / 0 | $159.806 | $190.509 | **19.21%** | $159.806 | 0.00% | yes |
| 18 | plain | 5 | 1 | 0 / 0 | 0 / 0 | $162.832 | $162.832 | 0.00% | $162.832 | 0.00% | yes |
| 19 | tight windows | 5 | 2 | 0 / 0 | 0 / 0 | $125.668 | $125.668 | 0.00% | $125.668 | 0.00% | yes |

**Result with the move: 20 of 20 within the gate, 19 of 20 exactly optimal, worst case 1.35% (instance 1).** Without it: 18 of 20 within the gate, 16 of 20 exactly optimal, worst case 19.21% (instance 17). The move is not better everywhere: instance 1 is optimal without it. The stockouts and the priority left are the optimum in every case, without and with it.

### Speed (reported, not a gate)

Planner alone, without the API, 20 runs on the development computer.

| Profile | Median | 95th percentile | Slowest | Median evaluations | Most evaluations | Stopped by a time limit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Seed (SC-01, 19 stations) | 201 ms | 302 ms | 338 ms | 16,736 | 16,736 | 0 |
| NFR-24 (100 stations, 10 warehouses, 30 tankers) | 1,195 ms | 1,532 ms | 1,673 ms | 79,301 | 99,551 | 0 |

With the exchange move, measured on another day: seed median 166 ms, 95th percentile 195 ms, 15,411 evaluations; NFR-24 median 1,028 ms, 95th percentile 1,325 ms, median 76,685 evaluations, most 98,219; none stopped by a time limit. The speed of the computer changes too much from run to run (the search without the move took about 3 times longer that day) to compare the times: compare the evaluations.

### Speed through the API and the worker thread (P6-T7, reported, not a gate)

`pnpm --filter @venzini/api perf:plans`, with the compiled worker, on the development computer. One new worker per plan, its start included.

| Target | Runs | Median | 95th percentile | Slowest | Limit |
| --- | ---: | ---: | ---: | ---: | ---: |
| NFR-19: generate a plan (API-11, SC-01) | 20 | 372 ms | 458 ms | 733 ms | 10 s |
| NFR-02: read a plan, API part (API-P2) | 50 | 24 ms | 29 ms | 34 ms | 300 ms |
| NFR-24: 100 stations, 10 warehouses, 30 tankers (worker) | 20 | 493 ms | 605 ms | 621 ms | 30 s |

None was stopped by the time limit (25 s for NFR-24). NFR-24 measures the calculation, not the database reads and the saving, because the seed has 20 stations.

| Health check | Median | 95th percentile | Slowest |
| --- | ---: | ---: | ---: |
| Nothing calculated | 3 ms | 4 ms | 15 ms |
| During a 100-station plan, in the worker | 4 ms | 5 ms | 9 ms |
| During the same plan, on the main thread | 341 ms | 401 ms | 401 ms |

**Memory of the api container** (512 MB, real image, 5 generations in a row): 108 MB before, at most 192 MB, 182 MB after. The worker gets no memory limit of its own.

### Speed of the edits, the decisions and the history (Phase 7, reported, not a gate)

`pnpm --filter @venzini/api perf:edits` and `perf:decisions`, over HTTP with the real PostgreSQL, on the development computer.

| Target | Runs | Median | 95th percentile | Slowest | Limit |
| --- | ---: | ---: | ---: | ---: | ---: |
| NFR-01: reorder or move, API part (API-13, SC-01) | 100 | 106 ms | 131 ms | 156 ms | 250 ms |
| NFR-01: the same on 100 stations | 100 | 154 ms | 193 ms | 216 ms | 250 ms |
| NFR-19: change a quantity, new plan included (API-13, SC-01) | 30 | 699 ms | 808 ms | 836 ms | 10 s |
| NFR-19: reject a delivery, new plan included (API-15, SC-01) | 30 | 696 ms | 785 ms | 797 ms | 10 s |
| NFR-20: history, 10,000 entries, no filter (API-17) | 40 | 14 ms | 15 ms | 24 ms | 200 ms |
| NFR-20: the last page | 40 | 40 ms | 44 ms | 45 ms | 200 ms |
| NFR-20: one filter (the slowest of day, months, type, station, user) | 40 | 14 ms | 17 ms | 29 ms | 200 ms |
| NFR-20: a search that finds nothing (the slowest search) | 40 | 80 ms | 98 ms | 104 ms | 200 ms |
| NFR-20: every filter and a search | 40 | 12 ms | 14 ms | 21 ms | 200 ms |

A search reads the names inside every entry, so its time grows with the log: about 80 ms for each 10,000 entries. No index was added.

### Limits of the routing results

- **Generated data.** Distances, orders and windows come from the generator, not from real deliveries.
- **The optimum is known only for small instances:** at most 8 stations, one warehouse, 1 or 2 tankers, and enough stock for every order. For the four scenarios and the 100 plans, the distance to the optimum is unknown.
- **Nearly full trips could cost much more than needed**, as instance 17 showed (47.62%). The exchange move fixes the cases seen; it does not prove that no other exists.
- **The result depends on the seed.** With seed 2, instance 3 of TC-AI-03b costs 6.98% above the optimum, over the 5% limit: 39 of 40 with the 4 seeds, 239 of 240 with 24. The gate checks seed 42 only.
- **One station fewer on TC-AI-03.** With seed 42 the 100 plans serve 1,281 stations with the exchange move and 1,282 without it. The search optimises Equation 23, not the number of stations served, and 43 of 400 plans are worse on Equation 23 with the move.
- **Which station to leave out is not compared with the optimum by the gate.** In all 10 instances of TC-AI-03b the best plan serves every station. Three checks cover the choice in part: known instance 10, where the best plan leaves out priority 2 and the search does the same (a regression test since the Phase 6 review, not a gate on new cases); SC-02, where the plan leaves 1 station of 19 without a stop; and TC-AI-03, where 619 station visits are left out over the 100 plans. For SC-02 and TC-AI-03 the validator proves that the plan breaks no rule and that each "no stock" reason is true, not that the best station was left out.
- **0 violations** means 0 of the rules the validator checks.

## TC-AI-05 business effect: Venzini against a simple rule, 28 days

SRS 3 and 16.3: 28 days simulated with Venzini's plans and with a baseline that "refills every station to capacity when it falls under safety stock, using the nearest free tanker, without forecasting". It feeds BG-01 (stockouts), BG-02 (litres above the target stock) and BG-03 (km and route fuel cost per delivered litre). **There is no pass mark**: the difference is reported, also where Venzini loses.

Command: `pnpm --filter @venzini/api eval:business`. Code: `apps/api/test/ai/business-*.ts`.

### Method, written and committed before the first run

**The same for all three**

- **Days:** 06 Oct to 02 Nov 2026, the 28 held-back days of TC-AI-01; all 20 stations, 40 tanks.
- **Demand:** the recorded sales of the sample data. A missing record is a lost record, not a day without sales: its demand is the mean of the nearest recorded day before and after (only the one before at the end of the data). ST020 Petrol 95 starts to sell on 24 Oct: its demand is 0 before.
- **A day:** the plan is made at the end of the day before, from the levels and the sales known then. The sales are spread evenly over the 1,440 minutes. A delivery enters the tank at its planned arrival. A tank never goes under 0 (what could not be sold is lost, not sold later) and never over its capacity. All sums are whole numbers, so nothing is lost by rounding.
- **Resources:** the seed's resource version of the day: 6 tankers, 6 drivers and the stock of each warehouse, new each day as in the seed. The days without a version (06 to 12 Oct, 02 Nov) use the version of 13 Oct. Distances, windows, compartments, unloading times and the fuel price are the seed's.
- **Start levels, evening of 05 Oct:** the seed has none, so there are two starts and no more:
  - **Start 1, spread:** each tank gets a level drawn evenly between its safety stock and its capacity (seed 42), as in a network where stations were refilled on different days.
  - **Start 2, low:** the levels that the seed gives for 02 Nov, many of them under the safety stock. ST017, whose levels are unknown there, starts at its safety stock.

**Venzini:** the production code, called directly: `buildInput`, the engine bound to `FORECAST_ENGINE` (`fc-auto-1.0.0`), `planningProblem` with ALG-03, the ALG-04 planner (seed 42, 200,000 evaluations, no time limit), the PlanValidator and ALG-05. Each evening it plans the next day, and every plan is approved as it is.

- The sales it knows are the litres really sold in its own simulation, so a stockout also lowers the sales it learns from. A lost record stays missing. The deliveries it knows are its own.
- A station left unserved the day before is carried over, as in the application.

**The baselines:** a station is due when one of its tanks is under its safety stock at the end of the day. All its tanks are then refilled to capacity (free space in whole 100 L). The most urgent station goes first: the lowest level divided by safety stock.

- **Baseline A (SRS):** one station per trip. The nearest free tanker is a tanker with a driver and a trip left, of the closest warehouse that has one and has the most urgent fuel. Between tankers of that warehouse: the one that can carry the most, then the earliest arrival, then the ID. When the station needs more than the tanker holds, the most urgent fuel is loaded first.
- **Baseline B (kinder):** the same, but a tanker with space left goes on to the nearest other due station, again and again. It goes only when it can bring the most urgent tank there back to its safety stock at least.
- **Hard rules of both:** the production's own code for compartments, times and pairs: one fuel per compartment, delivery windows, two trips per tanker, 30 minutes to reload, second trip back by 22:00, the day's stock, one visit per station and day. They leave as early as possible. The PlanValidator checks these rules on every baseline plan too.

**Measures, over the 28 days and the 40 tanks**

- Stockouts: times a tank reaches 0, hours at 0, litres lost.
- Average litres above the target, minute by minute, all tanks together. Target of a tank = safety stock + 7 × its average daily sales from 08 Sep to 05 Oct. ST020 Petrol 95 has no sales there: the average of the other Petrol 95 tanks of the same capacity.
- Average stock; km; trips; route fuel cost; litres delivered; km and cost per 1,000 L delivered.
- Stock left at the end: litres delivered and not sold yet are not a gain, but the next days need fewer trips.

After a run nothing is changed to make a result better. Only a real bug may be corrected, and then this section says so.

### Results (31 December 2026)

Two runs gave exactly the same output. No bug was found after the first run, and nothing was changed.

| Measure | Start 1: Venzini | Baseline A | Baseline B | Start 2: Venzini | Baseline A | Baseline B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **BG-01** Times a tank reaches 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Hours at 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Litres lost | 0 | 0 | 0 | 0 | 0 | 0 |
| **BG-02** Average litres above the target | **19,036** | 140,226 | 135,830 | **183** | 155,540 | 140,523 |
| Average stock (L) | 310,029 | 427,978 | 420,630 | 286,158 | 446,992 | 426,857 |
| **BG-03** km | 4,374.92 | **401.60** | 629.29 | 4,418.11 | **691.18** | 938.96 |
| Trips | 84 | 28 | 24 | 89 | 40 | 32 |
| Stops | 530 | 28 | 34 | 559 | 40 | 49 |
| Route fuel cost | $2,637.19 | **$280.42** | $435.01 | $2,666.82 | **$465.50** | $659.29 |
| Litres delivered | 619,300 | 742,400 | 724,200 | 830,200 | 1,054,500 | 983,100 |
| km per 1,000 L delivered | 7.064 | **0.541** | 0.869 | 5.322 | **0.655** | 0.955 |
| Route fuel cost per 1,000 L delivered | $4.26 | **$0.38** | $0.60 | $3.21 | **$0.44** | $0.67 |
| Stock at the start (L) | 370,315 | 370,315 | 370,315 | 159,315 | 159,315 | 159,315 |
| Stock at the end (L) | 280,779 | 403,879 | 385,679 | 280,679 | 504,979 | 433,579 |

The demand is 708,836 L for each of the six runs. These counts explain the results (`eval:business` prints them too):

| Count | Start 1: Venzini | Baseline A | Baseline B | Start 2: Venzini | Baseline A | Baseline B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Stations that needed a delivery and got none that day | 0 | 0 | 0 | 0 | 4 | 0 |
| Searches stopped by their limit | 0 | 0 | 0 | 0 | 0 | 0 |
| Litres per stop, average | 1,168 | 26,514 | 21,300 | 1,485 | 26,363 | 20,063 |
| Litres per stop, median (half of the stops are under it) | 1,100 | 28,950 | 24,600 | 1,200 | 27,850 | 20,800 |
| Stops at a station of another warehouse | 0 | 0 | 8 | 0 | 2 | 8 |

The whole output of `pnpm --filter @venzini/api eval:business` is in [business-28-days.md](evaluation-results/business-28-days.md).

### What it shows

- **BG-01, stockouts: no difference.** None of the three ever empties a tank, from either start. The safety stock of this network is about 4 to 5 days of sales, so even a rule that waits for it arrives in time. The simulation gives no proof that Venzini reduces stockouts.
- **BG-02, excess stock: Venzini wins clearly.** It keeps 86% fewer litres above the target than baseline A from start 1, and almost none from start 2. Its average stock is 28% and 36% lower. **The average stock is the more neutral measure:** the target is close to the level that Venzini fills to (see the limits below).
- **BG-03, km and cost: Venzini loses clearly.** It drives 11 and 6 times the km of baseline A, and each 1,000 L costs 11 and 7 times as much in route fuel.
  - The reason is the quantity rule, not the routes. FR-25 plans a station when it would fall under its safety stock within 7 days, and Equation 17 fills it only for those 7 days. The day after a delivery the tank is under that line again, so nearly every station gets a small delivery every day: 19 to 20 stops a day, half of them under about 1,200 L. Baseline A brings about 26,400 L per stop, every few weeks.
  - The stock left at the end does not explain it: from start 1, baseline A ends with 123,100 L more, which is worth about $47 at its own cost per litre, against a difference of $2,357.
- **Baseline B, meant to be kinder, drives more than A.** Its tankers go on to the nearest due station even when that station belongs to another warehouse (8 stops from each start), and a station that gets only the space left is due again sooner.
- The conclusion is the same from both starts.

### What it does not show

- It is a simulation on generated sales, one network, 28 days and two starts; not a result on real stations.
- **The target of BG-02 favours Venzini by its definition.** The target is the safety stock + 7 average days of sales; Venzini fills up to the safety stock + 7 days of forecast (Equation 17), and the baselines fill the whole tank, as the SRS asks. So Venzini stays near the target by its own rule.
- **Venzini knows the real weather of the next 7 days,** because the sample data has no old weather forecasts. In TC-AI-01, no weather at all costs 0.5 points of MAPE.
- Every plan is approved as it is and every trip arrives on time: no manager, no late tanker, no closed road.
- The demand is regular. With sudden peaks, longer driving or a smaller safety stock, waiting for the safety stock could empty tanks; this was not tested.
- The cost is the route fuel only (Equation 26): neither the drivers' hours, which would make many small deliveries dearer still, nor the money tied up in stock, which would favour Venzini.
- Larger, less frequent deliveries (a minimum delivery, or a longer refill horizon) are the obvious way to lower BG-03. Neither the SRS nor the SDD has such a rule, so nothing was changed.
