# STQA review – Release

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| nitpick | Release (`251fd0c..371c8e5`) | 31 Dec 2026 | 371c8e5 |

| Metric | Value |
| ------ | ----- |
| Statements % | 98.43 (5,163 of 5,245, API with the database) |
| Branches % | 96.26 (2,523 of 2,621, API with the database) |
| Defects found | 8 (0 High, 3 Medium, 5 Low) |

Tests and coverage come from the last green CI run of `main`: https://github.com/midozouari/venzini/actions/runs/52972850653 (commit 836836b). That run is older than PR 46, so it does not contain the TC-AI-05 tests. The run of 371c8e5 (https://github.com/midozouari/venzini/actions/runs/52979214470) was still waiting for its API job when the evidence was written. No test suite was run on the laptop. `pnpm lint` and `pnpm typecheck` were run for this review, both without an error.

## Gates

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| Statements, API | ≥ 80% | 98.43% | pass |
| Branches, API | ≥ 70% | 96.26% | pass |
| Engine lines, `src/**/engine/**` | ≥ 80% | No separate number in the evidence. The threshold is in `apps/api/vitest.config.mts:81`, unchanged, and the coverage job is green. All API lines: 98.66% | pass |
| Web app lines | ≥ 70% | No line number in the evidence (statements 89.74%, branches 85.3%). The web job is green | pass |
| Complexity | ≤ 10 | `pnpm lint`: no error | pass |
| Duplication | < 3% | Measured by tidy | see tidy |
| MAPE, TC-AI-01 | ≤ 15% | 8.82% (`docs/ai-evaluation.md`) | pass |
| Bias, TC-AI-01 | ≤ 5% | +2.76% | pass |
| Band coverage, TC-AI-01 | ≥ 75% | 83.7% | pass |

## Techniques used

| Technique | Used? | Example test |
| --------- | ----- | ------------ |
| Equivalence partitioning | Yes | `forecast-engine-choice.e2e-spec.ts:30`: model better, formula better, days without sales, short history |
| Boundary values | Yes, one gap (QA-R-06) | `choosing-engine.spec.ts:83`: a missing day at 0, 27, 28, 83 and 84 days back |
| Decision tables | Yes | `choosing-engine.spec.ts:53`: the rule of the choice |
| State transitions | Yes, unchanged | `trip.rules.spec.ts` (SM-03) |
| Use cases | Yes | `e2e/real`, `e2e/tests` |
| Statement and branch coverage | Yes | Istanbul, thresholds unchanged |
| Gray box, database | Yes | `purge.e2e-spec.ts`: forecasts of an `fc-auto` plan kept, those one day outside deleted |
| Comparison with a reference | Yes, one gap (QA-R-07) | `ml-model.spec.ts:31`: 200 Python cases within 1e-9 |
| Mutation by hand | Yes, but out of date (QA-R-02) | `docs/ai-evaluation.md:129` |

## Answers to the six points

**1. The rule that chooses the engine.** The code is equal to `docs/sdd-deviations.md:161-164`, to `MODEL-CARD.md` and to the request of Entry 148. The UK proof ran this same TypeScript code (`run-engines-on-uk.ts`), not a Python copy.

| Limit | Just before / just after | Tested? |
| ----- | ------------------------ | ------- |
| 0.9 × the error of the formula | 9 gives the model, 9.01 gives the formula (formula = 10) | Yes on `modelIsBetter`; not through `choose` (QA-R-06) |
| Equal errors, and both 0 | formula | Yes |
| A day missing in the last 28 | days 0 and 27 give `gap`, day 28 gives `not_enough_days` | Yes |
| 84 days in a row | day 83 gives the formula, day 84 no longer matters; a history of only 83 days gives the formula | Yes |
| A day of 0 litres | day 27 | Yes; not for days 28 to 83, where the code uses the same `sold()` test |
| New station | 13 days gives `short_history` | Yes, also ST020 in the API |
| No sales, similar stations | the common engine rules | Yes |
| Position of the 80% range | position 46 of 56, never negative, one value | Yes |

**2. Nothing after the reference date.** No later sale can enter.

- **Product:** the sales queries end at `ref` (`forecast.service.ts:153, 295`), the weather and events are split at `ref` (lines 322-325), and `inputAt` cuts each past forecast. The model inputs read only `target − 7k` and the 28 days up to `ref`.
- **Tests:** `choosing-engine.spec.ts:184`, TC-AI-01 (sales doubled or removed), and two tests of TC-AI-05.
- **Weather is the exception:** the weather of the target days is the real one in the evaluations. TC-AI-01 says so, TC-AI-05 does not (QA-R-04).

**3. TypeScript against Python.** Enough for normal rows, not for missing values (QA-R-07). The 224 input rows are 4 UK series × 8 reference days × 7 days, with Easter, bank holidays, Christmas and New Year.

**4. Tests made easier, skipped or deleted.** No test was weakened to hide a fault. Details are in "Checked and found fine".

**5. `docs/ai-evaluation.md`.** The Phase 9 UK numbers and the TC-AI-05 table are consistent. Four problems: QA-R-01, QA-R-02, QA-R-03 and QA-R-05.

**6. The 28-day simulation.** It is fair: same demand, start levels, daily resources, distances, compartments, windows and cost code. No fault was found that changes the conclusion. What is missing is in QA-R-04 and QA-R-08.

## Findings

### QA-R-01 – The gain of the wider range is compared with other days

- **Severity:** Medium
- **Where:** `docs/ai-evaluation.md:105`
- **Evidence:** The text says of the 340 days where the model was chosen: "The range made wider for each tank holds 79.4% of the sales **there**, against 62.3% for the saved range." The 62.3% is the row "Model alone" of line 91, over **9,711** days. The coverage of the saved range on the 340 days is never calculated: `apps/api/test/ai/run-engine-comparison.ts:63-66` stores only `formula` and `auto.result` (the widened range) for the chosen days.
- **Why it matters:** The two percentages come from different days, so the gain of 17 points is not proven. This sentence is the only proof of the widening on the sample data.
- **Suggested fix:** Add a third list, the model with its saved range on the chosen days (`alone` already exists at line 60). Run `eval:engines 52` and write the real number. Or write that 62.3% is for all the days the model can forecast.
- **Fix time:** under 5 minutes, plus one run of `eval:engines 52`
- **Changes what the user sees:** no

### QA-R-02 – "Do the gates catch a broken engine?" was measured on the old engine

- **Severity:** Medium
- **Where:** `docs/ai-evaluation.md:129-139` and `:146`
- **Evidence:** `git log -L 129,139:docs/ai-evaluation.md` gives one commit, b5083b9 of 23 December. The engine judged was then `fc-stat-1.0.0`; line 9 now says that `fc-auto-1.0.0` is judged. The section still says "637 tests" (now 1,413) and that litres +10% make "**all 3 gates fail**" (MAPE 15.3%).
- **Scenario with numbers:** The chooser now reacts to a broken formula.
  - Over the year, 670 of 2,080 choices (621 + 49, 32%) had enough days to compare.
  - With the formula at about 15.3%, the limit becomes 0.9 × 15.3 = 13.8%, and the model has about 9.4%. It would replace the broken formula for most of these tanks.
  - The network MAPE would then be about 0.68 × 15.3 + 0.32 × 9.4 = **13.4%, under the gate of 15%**. This is an estimate; the bias gate should still fail.
- **Why it matters:** The document gives an old proof as if it were true for the engine of the release. The gates are probably less sensitive now, because a fault in the formula is partly hidden by the model.
- **Suggested fix:** Make the three breaks again and write the new numbers. Or add the date and "measured with fc-stat-1.0.0, before the engine that chooses". Gates on the formula alone would remove the doubt.
- **Fix time:** 1 minute for the note; about 10 minutes for the three breaks, with only the unit tests
- **Changes what the user sees:** no

### QA-R-03 – "About 28,000 L per stop" is not what the table says

- **Severity:** Low
- **Where:** `docs/ai-evaluation.md:431`
- **Evidence:** "Baseline A brings about 28,000 L per stop". From the table: start 1 gives 742,400 L ÷ 28 stops = **26,514 L**; start 2 gives 1,054,500 ÷ 40 = **26,363 L**.
- **Why it matters:** A reader can check it in one division, and it is in the paragraph that explains why Venzini loses.
- **Suggested fix:** "about 26,000 L per stop".
- **Fix time:** under 1 minute
- **Changes what the user sees:** no

### QA-R-04 – TC-AI-05 does not say two things that help Venzini

- **Severity:** Medium
- **Where:** `docs/ai-evaluation.md:429` and `:436-442`; `apps/api/test/ai/business-simulation.ts:79` and `:172-176`
- **Evidence:**
  - **The target is almost Venzini's own refill level.** The simulation uses `t.safety_stock_l + 7 * daily`. Equation 17 (`alg03-risk-scorer.ts:37`) fills a tank up to `S + Σ ŷ`, the safety stock plus the forecast of 7 days. The baselines refill to capacity, as the SRS asks. So Venzini stays near the target by its rule, and a refill to capacity goes above it.
  - **Venzini knows the real weather of the next 7 days.** `forecastsOf` replaces only the sales and the deliveries of the sample. The weather after the reference date stays the recorded one (`production-input.ts:38-44, 61`). Line 377 says that the plan uses "the levels and the sales known then". The section does not mention the weather.
- **Why it matters:** "Venzini wins clearly" on BG-02 is correct arithmetic, but mostly a result of the definition. The target was fixed by the user before the run, so the method is not wrong; the explanation is missing. The weather effect is probably small: removing it costs 0.5 points of MAPE in TC-AI-01 (line 60).
- **Suggested fix:** Two lines in "What it does not show": the target is close to the level Venzini fills to, so BG-02 favours it by construction; the weather was the real one. The average stock (28% and 36% lower) is the more neutral number.
- **Fix time:** 1 minute
- **Changes what the user sees:** no

### QA-R-05 – Some numbers cannot be made again with the command given

- **Severity:** Low
- **Where:** `docs/ai-evaluation.md:424`, `:431`, `:433`, `:106`; `apps/api/test/ai/run-business-evaluation.ts:17-33`
- **Evidence:** `eval:business` prints 15 rows. None of them gives:
  - "Venzini left no station unserved, and no search was stopped by its limit" (line 424);
  - "half of them under about 1,200 L" (line 431);
  - "8 stops from each start" at a station of another warehouse (line 433).

  The speed line (106) names no command, and its "about 0.5 s more" has no script. The output of `eval:business` and `eval:engines` is not saved in Git, unlike `ml/results/*.json`. The numbers are copied by hand, and no test fails when a change of the planner makes them old.
- **Why it matters:** These statements explain the result, but a reader must trust them.
- **Suggested fix:** Print these counts in `eval:business`, save both outputs as files, and name `perf:network` for the speed.
- **Fix time:** about 5 minutes, plus one run of `eval:business`
- **Changes what the user sees:** no

### QA-R-06 – A test does not test "a little better"

- **Severity:** Low
- **Where:** `apps/api/src/forecast/engine/auto/choosing-engine.spec.ts:72`
- **Evidence:** The test is named "the same error, **and a little better**, keep the formula". It has one case: constant sales, both errors 0. A model that is a little better is tested only on the small function (`modelIsBetter(10, 9.01)`, line 56), never through `choose`.
- **Scenario:** If `choose` used `modelMape < formulaMape` instead of `modelIsBetter`, all the cases of `choose` in this file would still pass: clearly better, worse, and 0 against 0. Only tests on the sample data could notice.
- **Why it matters:** Entry 148 asked for this case, and the name says that it exists.
- **Suggested fix:** Add one case through `choose` with a model error between 0.9 × and 1 × the formula, and expect `not_better`.
- **Fix time:** about 3 minutes
- **Changes what the user sees:** no

### QA-R-07 – No reference case has a missing or an extreme value

- **Severity:** Low
- **Where:** `ml/models/reference-cases.json`, `ml/src/saved_model.py:59-74`, `ml/models/MODEL-CARD.md:102` and `:128`
- **Evidence:**
  - The 200 cases are random real rows of 2025. A search for `NaN` or `null` finds nothing there, nor in `input-cases.json`.
  - TypeScript reads a missing temperature as 0 (`trees.ts:77`). This follows LightGBM's rule, and the four rules for missing values are tested by hand (`ml-model.spec.ts:146-159`). But no answer of the real Python model with a missing value is compared.
  - The model card says "Temperature unknown: 4.86%" and "Without any temperature the error is only 0.06 points higher". That was measured with **the average of the last 7 days** in place of the temperature (`final_test.py:107-116`). The product does something else: 0, the same as the average of 28 days.
- **Why it matters:** One missing weather day in the last 28 makes this input missing for all 7 days, so the case is real. The risk of a wrong number is low: all 1,200 trees have only decision type 2, the type that the hand test covers.
- **Suggested fix:** Add about 20 cases from Python with a missing temperature and with extreme values (ratios of 0.01 and 5, ±30 °C, a value equal to a threshold). Correct the two sentences of the model card, or measure the product's rule.
- **Fix time:** about 10 minutes, with the Python environment
- **Changes what the user sees:** no

### QA-R-08 – The rules of the baselines are only partly tested

- **Severity:** Low
- **Where:** `apps/api/test/ai/tc-ai-05-business.spec.ts:55-93`, `apps/api/test/ai/business-baseline.ts:101-111`
- **Evidence:** The example by hand has one warehouse, one tanker and one fuel per station. No test gives an expected answer for:
  - "the closest warehouse with a free tanker" and the next warehouse when it has none;
  - the choice between two tankers;
  - two fuels, the most urgent first;
  - an empty warehouse.

  The validator cannot see these faults, because `BASELINE_RULES` leaves out `BR-17` (closest warehouse) and `COMPLETE`. A due station that gets no tanker is skipped (`continue`, line 100), and the plan returns `unserved: []`. The document reports unserved stations for Venzini only.
- **Why it matters:** The large difference in km depends on the baselines being right. No fault was found when reading the code.
- **Suggested fix:** One example by hand with two warehouses and two fuels, and one row "due stations not served that day" for the three.
- **Fix time:** about 10 minutes
- **Changes what the user sees:** no

## Checked and found fine

- **Skipped tests:** none since the base. The only `skip` in the app and browser tests is older (`e2e/tests/network.spec.ts:156`, needs Chromium). One Python test skips itself in CI because the Ecuador table is private.
- **Deleted tests:** no test file was deleted. One assertion went away in `data-module.e2e-spec.ts` (`repo.dataUnavailable()`), together with the unused method. The field-by-field test of `forecast-input-parity` was replaced by a stronger one: the whole input is equal for all 40 series.
- **Thresholds and exceptions:** no change in `packages/config`, the API's Vitest file, the Playwright files or the Sonar file. The new ESLint ignore covers only `ml/.venv` and `private-data`. CI gained the Python job and `check:imports`.
- **Changed expected values:** each has a reason. ST014 goes from 83.4 to 79.1 h because it uses the model. The versions became `fc-auto-1.0.0` and `tpl-1.9.0`, and the quoted sentences follow the approved words.
- **`forecasts.e2e-spec.ts` now runs with `FORECAST_ENGINE=formula`:** written in the file and asked for in Entry 148. The default engine has its own API test with four kinds of tank.
- **Longer limits of `purge.e2e-spec.ts`:**
  - The two tests go from 30 to 60 s, and the wait for two purges from 5 to 30 s.
  - What the user would feel is still checked: each request during a purge takes under 5 s. The counts are still exact (2,001 plans, 20,000 forecasts).
  - `removeAfterTest` deletes rows only after the assertions.
  - The real slowness was corrected in the SQL (8e1a5c6), not hidden by the limit.
  - Limit of this test: its 2,000 plans are of one day and of the formula, so it does not measure many days of `fc-auto` plans.
- **Web test limit of 30 s:** more time only, no assertion changed.
- **`database-time-limit.e2e-spec.ts`:** same assertions, now on a day of its own.
- **Browser tests:** the repeated clicks moved to `e2e/steps.ts`, with the same steps and the same expectations.
- **The model copy:** `ml-model-copy.spec.ts` compares it with `ml/models`, and a fixed SHA-256 is checked at start. A missing or damaged file is tested.
- **The generated cases:** `test_engine.py` makes the input cases again, and `test_models.py` checks the 200 answers against the saved model.
- **The UK proof:** every number of `docs/ai-evaluation.md:109-117` equals `ml/results/engine-steps.json`: 7.467, 4.77 and 4.886% MAPE; 75.76, 79.5 and 83.12% coverage; 37 and 0 series under 70%; 94.35% use of the model.
- **The final test:** the values checked in the model card equal `ml/results/test-steps.json` (4.793, 7.455, 7.943, 4.856, 17.04 and 10.65%).
- **The TC-AI-05 table, recalculated:**
  - Start stock + delivered − 708,836 L = end stock, for all six runs.
  - All km and cost per 1,000 L are right, and so are 86%, 28%, 36%, 11 and 6 times, 123,100 L, $47 and $2,357.
- **How the simulation counts:**
  - Whole numbers, minute by minute, tested by hand for stockouts, lost litres and litres above the target.
  - km and cost come from the same `routeOf` and ALG-05 code for the three, return trip included.
- **Order of the commits:** the method of TC-AI-05 (cf2332a, 14:31) comes before its code (14:34) and its results (14:36). The engine and its proof script come before the UK results.

## Could not check

- **Whether the MAPE gate still fails with a broken formula (QA-R-02).** Experiment: multiply the litres by 1.10 in `demand.ts`, run `pnpm --filter @venzini/api exec vitest run --project unit test/ai/tc-ai-01-accuracy.spec.ts`, read the three numbers, then undo the change.
- **The real coverage of the saved range on the 340 days (QA-R-01).** Experiment: add the list described there and run `eval:engines 52`.
- **The answer of the Python model for a missing value (QA-R-07).** Experiment: `SavedModel().raw(x)` on 20 reference rows with input 10 set to NaN, compared with `predict` in TypeScript.
- **"The real weather helps both engines equally"** (`past-input.ts:13-14`, `docs/sdd-deviations.md:162`). No measurement was found. Experiment: `eval:engines` with the weather of the past target days removed, then compare the two MAPE and the number of tanks that use the model.
- **That the output of `eval:business` and `eval:engines` is still the one in the document.** Both would have to be run again; no saved output exists.
- **"Two runs gave exactly the same output"** and "run once" for the UK proof. Git shows the order of the commits, not the number of runs.
- **The exact words of BG-02 in the SRS.** The PDF could not be opened with the tools of this review. The wording was read in the prompt log (Entry 154).
