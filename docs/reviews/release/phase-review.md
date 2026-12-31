# Phase review – Release

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| captain-drop | Release | 31 Dec 2026 | 371c8e5 (base 251fd0c) |

| Metric | Value |
| ------ | ----- |
| Blockers | 0 |
| Total findings | 24 (6 should fix, 18 nice to have) |
| Verdict | **Ready to merge** |

## Verdict

**Ready to merge: there is no blocker.** The three reviews found no wrong plan or forecast, no security hole that can be used, no lost data, nothing private in Git, and nothing that stops the repository from starting. The six "Should fix" findings are all about documents that say something incomplete, old or not proven; they should be corrected before the release 1.0.0.

## All findings

The proof and the suggested fix of each finding are in `security.md` (SEC), `stqa.md` (QA) and `code-quality.md` (CQ).

The fix times are captain-drop's estimates for an AI agent that makes the change. They do not include CI or the user's review. The reviews give longer times for many of the SEC and CQ findings (up to 1 hour).

| ID(s) | What is wrong | File:line | Level | Fix time | Changes what the user sees |
| ----- | ------------- | --------- | ----- | -------- | -------------------------- |
| SEC-R-01 = CQ-R-08 | The open High alert on LightGBM (CVE-2026-92786, only in `ml/`) is in no document, and the security report says that no High finding is known. | `docs/security-report.md:13`, `:41`; `docs/security-checklist.md:36`; `docs/quality-report.md:15`, `:137`; `docs/known-limits.md:27`; `docs/backlog.md` | Should fix | 2 min | no |
| QA-R-02 | The proof that the gates catch a broken engine was made with the old engine, and "all 3 gates fail" is no longer true for litres +10%. | `docs/ai-evaluation.md:129-139`, `:146` | Should fix | 1 min for the text; about 10 min if all three breaks are made again | no |
| QA-R-01 | The gain of the wider range is compared with a number from other days (62.3%). | `docs/ai-evaluation.md:105` | Should fix | 1 min for the text; a few minutes more to add the number to the script and run it | no |
| QA-R-04 | The 28-day simulation does not say two things that help Venzini: the target is close to its own refill level, and it knows the real weather. | `docs/ai-evaluation.md:429`, `:436-442`; `apps/api/test/ai/business-simulation.ts:79`, `:172-176` | Should fix | 1 min | no |
| CQ-R-07 | The quality report still has many numbers from before Phase 9 and Ponytail. | `docs/quality-report.md:3` and the rows listed in `code-quality.md` | Should fix | 3 min | no |
| CQ-R-09 | CLAUDE.md and AGENTS.md are behind, and AGENTS.md misses the rule that `private-data/` never goes to Git. **Raised from Low:** the missing rule protects private data. | `CLAUDE.md:3`; `AGENTS.md:3`, `:23` | Should fix | 2 min | no |
| CQ-R-11 | The installation guide, the known limits and the index say nothing about the trained model, nor what to do if its file is missing. | `docs/installation-guide.md:23`, `:99`; `docs/known-limits.md:5`, `:40`; `docs/README.md:22` | Nice to have | 2 min | no |
| QA-R-07 | No automatic test compares Python and TypeScript with missing or extreme values, and two sentences of the model card describe another rule than the product's. | `ml/models/reference-cases.json`; `ml/src/saved_model.py:59-74`; `ml/models/MODEL-CARD.md:102`, `:128` | Nice to have | 5 min, plus the Python tests | no |
| QA-R-08 | The rules of the two simple baselines are only partly tested, and their stations not served are not reported. | `apps/api/test/ai/tc-ai-05-business.spec.ts:55-93`; `apps/api/test/ai/business-baseline.ts:101-111` | Nice to have | 5 min, plus one run of `eval:business` | no |
| QA-R-06 | The test "a little better" has no case where the model is a little better. | `apps/api/src/forecast/engine/auto/choosing-engine.spec.ts:72` | Nice to have | 2 min | no |
| QA-R-05 | Some numbers of the evaluation are not printed by the command given, and its output is not saved. | `docs/ai-evaluation.md:106`, `:424`, `:431`, `:433`; `apps/api/test/ai/run-business-evaluation.ts:17-33` | Nice to have | 3 min, plus one run of `eval:business` and one of `eval:engines` | no |
| QA-R-03 | "About 28,000 L per stop" is wrong: the table gives about 26,400 L. | `docs/ai-evaluation.md:431` | Nice to have | under 1 min | no |
| SEC-R-02 | The Python libraries have no update rule, no audit in CI and no lock file. | `.github/dependabot.yml:5`; `.github/workflows/ci.yml:440`; `ml/requirements.txt:1` | Nice to have | 3 min; about 5 min with a lock file | no |
| SEC-R-03 | The model card does not name all its data sources, nor any licence. | `ml/models/MODEL-CARD.md:78` | Nice to have | 1 min | no |
| SEC-R-04 (older) | An old exception to the waiting time for new packages is still there and is not documented. | `pnpm-workspace.yaml:21` | Nice to have | 1 min | no |
| CQ-R-10 | The main README misses Phase 9 and Ponytail in several places. | `README.md:214`, `:227`, `:231`, `:278`, `:297`, `:312` | Nice to have | 2 min | no |
| CQ-R-13 | The backlog keeps items open that are done, or that belong to finished phases. | `docs/backlog.md:161`, `:169`, `:179`, `:215`, `:243`, `:249`, `:253`, `:273`, `:275`, `:296-301` | Nice to have | 2 min | no |
| CQ-R-12 | Six other documents have statements that are no longer complete or true. | `docs/stqa-plan.md:15-18`; `docs/performance-report.md:3`; `docs/sdd-deviations.md:156`; `docs/security-checklist.md:46-52`; `docs/ai-usage-log.md:11`; `docs/forecast-backtest.md:169` | Nice to have | 3 min | no |
| CQ-R-01 | A comment names a test file that does not exist. | `apps/api/src/forecast/engine/ml/ml-inputs.ts:8` | Nice to have | under 1 min | no |
| CQ-R-02 | The lint configuration, the README and the tidy agent still describe exceptions that are gone. | `packages/config/eslint.config.js:70-71`; `.claude/agents/tidy.md:36`; `README.md:297` | Nice to have | 1 min | no |
| CQ-R-03 | `dueStations` is exported but used only in its own file. | `apps/api/test/ai/business-baseline.ts:46` | Nice to have | under 1 min | no |
| CQ-R-04 | The names `FINAL`, `scores` and `FORECASTS` have two meanings in `ml/src`. | `ml/src/engine_proof.py:36`, `:76`; `ml/src/final_test.py:88`; `ml/src/features.py:68`; `ml/src/uk.py:340` | Nice to have | 5 min, plus the Python tests | no |
| CQ-R-05 | The function `make_rows` is 85 lines long and does several jobs. | `ml/src/features.py:125-209` | Nice to have | 3 min, plus the Python tests | no |
| CQ-R-06 | The Stations and Users pages keep the same page frame twice. | `apps/web/src/pages/admin/StationsPage.tsx:60`; `apps/web/src/pages/admin/UsersPage.tsx:48` | Nice to have | 3 min, plus the web tests | no |

**Duplicates merged:** SEC-R-01 = CQ-R-08. The three reviews have 25 findings; 24 are left. **Levels changed:** only CQ-R-09.

## Checked by the main session

These facts come from the main session, not from the three reviewers.

- **CI:** the run of 371c8e5 is now green, 9 of 9 jobs: https://github.com/midozouari/venzini/actions/runs/52979214470.
- **Unit tests:** contracts 240, sample data 119, web 623, API 1,420: **2,402** in total. The API with the database runs 3,149 tests, so 1,729 use the database.
- **SEC-R-01 = CQ-R-08:** confirmed. The CVE is in no document and still has no fixed version. LightGBM is not in the product.
- **QA-R-01:** confirmed and measured in a copy outside the repository. On the 340 days where the model was chosen, the saved range holds 59.4% of the sales and the widened range 79.4%.
- **QA-R-02:** confirmed and measured. With the litres of the formula +10%, MAPE is 13.6% (passes the 15% gate), bias +10.0% (fails) and coverage 66.0% (fails). The broken engine is still caught.
- **QA-R-04:** confirmed by reading the code. The target is the safety stock plus 7 average days; Venzini's refill is the safety stock plus 7 forecast days. The weather is the recorded one.
- **QA-R-07:** 2,222 rows with missing values, zero, extreme values and values equal to a threshold were compared between Python and TypeScript. All 6,666 answers are exactly equal, so the product is right. Only the automatic test and the two sentences of the model card are missing.
- **CQ-R-07:** confirmed on a sample of its lines: MAPE, API coverage, test counts and the 80 browser tests.
- **CQ-R-01, 02, 03, 09, 10, 11, 13 and SEC-R-02, 03, 04:** the samples checked are right.

## Findings that were wrong or need a correction

No finding was wrong. These details need a correction:

- **QA-R-01:** the review says that the gain of 17 points is not proven. It is now measured, and it is larger: 20 points (59.4% to 79.4%). Only the comparison with 62.3% is wrong.
- **QA-R-02:** the review estimated a MAPE of 13.4%; the measured value is 13.6%. Now 2 of 3 gates fail, not all 3. Its "now 1,413" unit tests is now 1,420.
- **QA-R-03:** the review suggests "about 26,000 L". The two starts give 26,514 L and 26,363 L, so "about 26,400 L" is closer.
- **CQ-R-07:** use the numbers of the new run: 2,402 unit tests with 1,420 for the API, not 2,395 with 1,413. The 1,729 database tests and the API coverage stay the same.
- **CQ-R-07, numbers left open:** functions coverage is 79.26% for contracts, 98.91% for sample data and 90.95% for the web app. Web lines are 1,737 of 1,901 (91.37%).

## What no agent could check

- **The other two breaks of QA-R-02:** only litres +10% was measured again with the engine of the release.
- **The images:** they were built before PR 46, which changes sentences, tests and documents, not the forecast code.
- **The evaluation outputs:** nobody checked that a full new run of `eval:business` and `eval:engines` gives the numbers of the document.
- **"Two runs gave exactly the same output" and "run once" for the UK proof:** Git does not show the number of runs.
- **"The real weather helps both engines equally":** no measurement was found.
- **The exact words of BG-02 in the SRS:** the PDF could not be opened; the prompt log was used.
- **A model file that is too large:** the result was deduced from the code, not run.
- **The npm overrides:** whether a newer Prisma makes some of them unnecessary.
- **The engine lines by folder:** there is no separate number; the threshold is unchanged and the coverage job is green.
- **SonarCloud:** its present grades were not read.
- **Backlog line 298 (pull request #13):** its state on GitHub was not checked.
- **The raw color in `PlanMap.tsx:13`:** tidy did not check whether it is older than the base.
- **Files not read in full by tidy:** several `ml/src` files (charts, download, exploration and others), four web files and some mock handlers. The list is in `code-quality.md`.

## Gates

As reported by nitpick and tidy, except the web app lines, which come from the main session.

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| Statements, API | ≥ 80% | 98.43% | pass |
| Branches, API | ≥ 70% | 96.26% | pass |
| Engine lines | ≥ 80% | no separate number; all API lines 98.66% | pass (coverage job green) |
| Web app lines | ≥ 70% | 91.37% | pass |
| Complexity | ≤ 10 | highest 10 | pass |
| Duplication | < 3% | 0.72% | pass |
| MAPE, TC-AI-01 | ≤ 15% | 8.82% | pass |
| Bias, TC-AI-01 | ≤ 5% | +2.76% | pass |
| Band coverage, TC-AI-01 | ≥ 75% | 83.7% | pass |

## Settled after the verdict (added by the main session)

These points of "What no agent could check" are now answered. None changes the verdict.

- **`eval:business`:** run again in a copy outside the repository; every number of the TC-AI-05 table is the same.
- **`eval:engines 52`:** run again in the same copy; the yearly table and the 340 chosen days are the same as in `docs/ai-evaluation.md`.
- **BG-02 in the SRS:** "Average litres above target stock level vs. baseline", as the simulation measures it.
- **Pull request #13:** closed without a merge, so the line `docs/backlog.md:298` is no longer to do as written.
- **The raw color in `PlanMap.tsx:13`:** older; it was already there at 251fd0c.

## What was fixed (added by the main session, 31 December 2026)

**20 of the 24 findings are fixed on the branch `release-review`:**

| Commit | Findings |
| ------ | -------- |
| `7a53757` (tests, evaluation scripts, one comment) | QA-R-06, QA-R-08, CQ-R-01, CQ-R-03 |
| `7a53757` and `0c43310` (test or script, then the text) | QA-R-05, QA-R-07 |
| `0c43310` (documents and settings) | SEC-R-01 = CQ-R-08, SEC-R-03, SEC-R-04, QA-R-01, QA-R-02, QA-R-03, QA-R-04, CQ-R-02, CQ-R-07, CQ-R-09, CQ-R-10, CQ-R-11, CQ-R-12, CQ-R-13 |

- **SEC-R-01:** the alert is now written in the documents. It stays open on GitHub, because LightGBM has no corrected version.
- **QA-R-02:** the other two breaks are measured too. Band half as wide: the coverage gate fails. Holidays back in the baseline: no gate fails, 4 other tests do.

**4 are left for after the release**, with their reasons in `docs/backlog.md`: SEC-R-02, CQ-R-04, CQ-R-05, CQ-R-06.
