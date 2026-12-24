# AI evaluation: forecast and risk (Phase 5, P5-T7)

The SRS 16.3 AI tests for the Phase 5 components, AIC-01 forecasting and AIC-02 risk.

> **The data is generated** (`packages/sample-data`, seed 42). These results prove that the evaluation pipeline works and that the engine keeps its rules. They do not measure real-world accuracy, which only real sales can show (Phase 9).

## Method

- **Engine judged:** the class `ForecastModule` binds to `FORECAST_ENGINE`, read from the module's metadata. In Phase 5 that is `fc-stat-1.0.0`. A new engine (Phase 9) is judged by the same tests.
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
| MAPE | 8.9% | ≤ 15% | pass |
| Bias | +2.9% | \|bias\| ≤ 5% | pass |
| 80% band coverage | 84.1% | ≥ 75% | pass |

### Without a gate

| Group | Days | MAPE | Bias | Coverage |
| --- | ---: | ---: | ---: | ---: |
| Diesel | 548 | 8.6% | +2.7% | 86.3% |
| Petrol 95 | 531 | 9.1% | +3.2% | 81.7% |
| Tunis Centre | 378 | 8.3% | +2.9% | 84.1% |
| Tunis North | 332 | 9.0% | +3.1% | 84.9% |
| Tunis South | 369 | 9.3% | +2.8% | 83.2% |
| Week 1 (06–12 Oct) | 268 | 10.0% | +5.6% | 83.6% |
| Week 2 | 264 | 8.2% | +1.9% | 82.2% |
| Week 3 | 272 | 9.5% | +4.7% | 83.8% |
| Week 4 (27 Oct – 02 Nov) | 275 | 7.8% | −0.6% | 86.5% |

**The 5 worst series by MAPE:**

| Series | MAPE | Bias | Coverage |
| --- | ---: | ---: | ---: |
| ST010 Petrol 95 | 15.7% | +8.6% | 78.6% |
| ST014 Petrol 95 | 14.8% | +8.0% | 85.7% |
| ST004 Diesel | 14.2% | +2.7% | 82.1% |
| ST006 Diesel | 14.2% | +4.7% | 81.5% |
| ST015 Diesel | 12.7% | +3.8% | 80.8% |

Each worst series has only 26–28 days, so one series can sit above the network gate while the network passes.

**With no weather** (every target day without weather): MAPE 9.4%, bias +3.7%, coverage 82.4%. The normal run uses the recorded weather as if it had been forecast, which flatters it. Removing the weather costs 0.5 points of MAPE.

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

### Other AI tests

| Test | Phase 5 check | Where |
| --- | --- | --- |
| TC-AI-02 | SC-07: 23, 24, 72 and 73 h give high, medium, medium and low with the real engine and scorer, 100% correct. 69% is uncertain, 70% is not. | `test/backtest/risk-scenarios.seed.spec.ts`, `statistical-engine.spec.ts` |
| TC-AI-04b | Every number, name and date in each forecast sentence, at 02 Nov and on 52 earlier Mondays, and in each alert sentence, comes from the data. | `test/backtest/forecast-sentences.seed.spec.ts`, `test/api/network.e2e-spec.ts` |
| TC-AI-04c | 0 of the 40 forecasts without an explanation; 0 high-risk tanks without a reason; 0 tanks without data and without a reason. | `test/api/tc-ai-04c-coverage.e2e-spec.ts` |
| TC-AI-06 | SC-08: remote, low-volume ST018 is high risk at 12 h, ranks ahead of every medium- and low-risk station and gets its reason. | `test/backtest/risk-scenarios.seed.spec.ts` |

### Do the gates catch a broken engine?

Each break was made in the engine code for one run of the unit tests (637 tests), then removed. `git diff` of `src/forecast/engine` was clean afterwards.

| Break | TC-AI-01 result | Tests that failed |
| --- | --- | --- |
| Litres +10% (`demand.ts`) | MAPE 15.3%, bias +13.2%, coverage 61.6%: **all 3 gates fail** | 20: the 3 gates, TC-AI-02 (SC-07, 2 tests), TC-AI-06 (SC-08 12 h), 11 ALG-01 unit tests, 3 engine tests |
| Band half as wide (`confidence.ts`) | coverage 54.5%: **the coverage gate fails** (MAPE and bias unchanged) | 7: the coverage gate, 3 band unit tests, 3 engine tests |
| Holidays back in the baseline (`demand.ts`) | MAPE 8.8%, bias +2.7%, coverage 84.0%: **no gate fails** | 3: the ALG-01 unit test "leaves a past holiday out of the weekday baseline", TC-AI-02 (SC-07, 2 tests) |

**TC-AI-01 cannot see the holiday break.** The 4 held-back weeks contain few holidays, and their baselines barely move. The P5-T2 backtest measured this effect over a year: on holidays, MAPE was 9.7% with them left out of the baseline (version C), against 31.7% for the plain SDD formula (version B). The rule is guarded by its unit test and by the pinned SC-07 levels.

## Limits

- **Generated data.** The generator's weekly pattern, events and calendar have the model's own shape (see "What flatters these numbers" in `docs/forecast-backtest.md`).
- **Weather is known exactly.** The recorded weather is used as if it had been forecast. The no-weather row shows the other extreme.
- **One held-back period of 4 weeks** (1,079 days). The weekly bias ranges from −0.6% to +5.6%, so a different 4 weeks could give a different overall bias.
- **The gates cannot see a holiday break.** Putting holidays back in the weekday baseline passes all three gates (MAPE 8.8%, bias +2.7%, coverage 84.0%), because the 4 held-back weeks have too few holidays. The rule is covered by its ALG-01 unit test and the SC-07 tests, not by TC-AI-01. The gates stay as they are.
- **Holiday eves stay too low.** They are not modelled (a known limitation from P5-T2).
- **TC-AI-04c covers only part of FR-27.** API-09 gives a reason only for high-risk tanks. FR-27 asks for a reason for every station in the plan, medium and low included. That comes with the plan's `stop.reason` in Phase 6. Priorities are explained in Phase 6 too.
- **TC-AI-01b no events:** confidence does not drop, by design (above).
- **TC-AI-01b 10% removed:** confidence does not drop in 12 of 40 series, for the three reasons above (`docs/sdd-deviations.md`).
- **TC-AI-01 passes no deliveries.** Its inputs come from the backtest's `inputFor`, which passes no past deliveries; the API passes the approved deliveries of the last 28 days. fc-stat-1.0.0 ignores them (the orders factor is neutral), and the forecast is the same for all 40 series at 02 Nov and 05 Oct 2026 (`apps/api/test/api/forecast-input-parity.e2e-spec.ts`). A model that uses deliveries needs the production `buildInput` here (`docs/backlog.md`, Phase 9).
