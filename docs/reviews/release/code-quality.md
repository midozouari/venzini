# Code quality review – Release

| Agent | Phase | Date | Commit reviewed |
| --- | --- | --- | --- |
| tidy | Release | 31 Dec 2026 | 371c8e5 |

| Metric | Value |
| --- | --- |
| Highest complexity | 10, at the limit of 10, in 25 or more functions. Examples: `Construction.search` (`apps/api/src/routing/engine/construction.ts:185`), `checkPlan` (`apps/api/src/routing/plan-write.ts:17`), `Approvals` (`apps/web/src/pages/approvals/ApprovalsPage.tsx:210`), `Planner` (`apps/web/src/pages/planner/PlannerPage.tsx:147`). None above 10. `MVP baseline P2-T8` exceptions left: 0. TypeScript and JavaScript only |
| Duplication % | 0.72% (674 of 93,874 lines, 76 clones), `pnpm dup` on the whole repository, tests included. `apps/api/src/forecast` with `apps/api/test/ai`: 0.07% (6 of 8,479 lines, 1 clone). `ml/src` with `ml/tests`: 0% (0 of 2,886 lines) |
| Findings | 13 (0 High, 2 Medium, 11 Low) |

Scope: `git diff 251fd0c..371c8e5`. `pnpm lint` passes with no output. No test suite was run; test and coverage numbers come from the CI logs, through the main session and `docs/ponytail-report.md`.

## Findings

### CQ-R-01 – A comment names a test file that does not exist

- **Severity:** Low
- **Where:** `apps/api/src/forecast/engine/ml/ml-inputs.ts:8`
- **Evidence:** the comment says "ml-inputs.spec.ts compares it with the model's own list". `git ls-files` has no such file. The comparison is in `ml-model.spec.ts:27-28` (`expect(model.inputs).toEqual([...ML_INPUTS])`).
- **Why it matters:** the order of the 22 inputs is the most fragile point of the TypeScript model, and the reader is sent to a proof that is not there.
- **Suggested fix:** write `ml-model.spec.ts`.
- **Fix time:** 1 minute
- **Changes what the user sees:** no

### CQ-R-02 – The lint configuration still describes exceptions that are gone

- **Severity:** Low
- **Where:** `packages/config/eslint.config.js:70-71`; the same idea in `.claude/agents/tidy.md:36` and `README.md:297`
- **Evidence:** "MVP functions above it carry a one-line exception "MVP baseline P2-T8 (N)"; new code never does." A search for `P2-T8` finds no exception in the code, and `docs/backlog.md:214` says "no exception is left".
- **Why it matters:** a developer could think that such an exception is still allowed.
- **Suggested fix:** "Cyclomatic complexity at most 10 per function, with no exception (P8-T9)." In `tidy.md`, remove the sentence about the known exceptions.
- **Fix time:** 5 minutes
- **Changes what the user sees:** no

### CQ-R-03 – `dueStations` is exported but used only in its own file

- **Severity:** Low
- **Where:** `apps/api/test/ai/business-baseline.ts:46`
- **Evidence:** in `apps/api/test` the name appears only at `:46` (definition) and `:208` (use). `tc-ai-05-business.spec.ts:3` imports only `baselinePlan` and `EveningStation`.
- **Why it matters:** an export says that another file needs it. Small dead surface in new code.
- **Suggested fix:** remove `export`.
- **Fix time:** 1 minute
- **Changes what the user sees:** no

### CQ-R-04 – The same name has two meanings in `ml/src`

- **Severity:** Low
- **Where:** `ml/src/engine_proof.py:36` and `:76`, `ml/src/final_test.py:88`, `ml/src/features.py:68`, `ml/src/uk.py:340`
- **Evidence:**
  - `FINAL` is the 22 inputs of the model in `features.py`, and the columns of the clean table in `uk.py`.
  - `scores` takes `(about, ratio, low, high)` in `final_test.py`, and `(table, name)` in `engine_proof.py`.
  - `engine_proof.py:19` imports `FORECASTS`, then `:36` replaces it: `FORECASTS = {**FORECASTS, NAMES["auto"]: "#c0632d"}`.
- **Why it matters:** the modules import from each other, so a reader must check each time which one is meant. No wrong number comes from it.
- **Suggested fix:** for example `MODEL_INPUTS` and `TABLE_COLUMNS`, `engine_scores`, and `COLORS` for the extended list. The notebooks also import some of these names, so change them together.
- **Fix time:** 30 minutes
- **Changes what the user sees:** no

### CQ-R-05 – `make_rows` is 85 lines long and does several jobs

- **Severity:** Low
- **Where:** `ml/src/features.py:125-209`
- **Evidence:** one function checks the table, makes the grids and averages, makes the calendar of each nation, calculates 33 inputs for each day ahead, builds the `about` table and joins everything. It is the longest function that I read in `ml/src`. Its complexity stays under 10 (`docs/ponytail-report.md:21`, ruff), so no gate shows it.
- **Why it matters:** this function decides that nothing after the reference day enters the training. It is the one to read most easily.
- **Suggested fix:** move the `columns` dictionary and the `about` table (`:169-205`) into two helpers. Not needed before the release; `test_models.py` and the input cases protect such a change.
- **Fix time:** 45 minutes
- **Changes what the user sees:** no

### CQ-R-06 – The Stations and Users pages keep the same frame twice

- **Severity:** Low
- **Where:** `apps/web/src/pages/admin/StationsPage.tsx:60` and `apps/web/src/pages/admin/UsersPage.tsx:48`
- **Evidence:** `pnpm dup` reports three clones: `StationsPage.tsx:15-32`, `60-71`, `77-92` against `UsersPage.tsx:7-24`, `48-59`, `65-80` (imports, the `open` and `done` helpers, the frame of the page).
- **Why it matters:** these are the clearest clones left in the product code. The size is small, and the Ponytail report already lists them under "Seen, not changed".
- **Suggested fix:** leave them, or put `action`, `result`, `open` and `done` in one hook in `features/admin/parts.tsx` when a third admin page comes.
- **Fix time:** 20 minutes
- **Changes what the user sees:** no

### CQ-R-07 – The quality report has the numbers from before Phase 9 and Ponytail

- **Severity:** Medium
- **Where:** `docs/quality-report.md:3`, with 23 rows in the table below
- **Evidence:** `:24` says "2,308 (232 + 119 + 623 + 1,334)"; the last green CI run says 240 + 119 + 623 + 1,413 = 2,395. `:16` says MAPE "8.9%"; `docs/ai-evaluation.md:30` says 8.8%. `:80` says of the bare `.sort()` calls "In the backlog"; none is left in the code.
- **Why it matters:** this is the document that proves the quality of the release. Its lines on complexity and duplication are already from after Ponytail and the others are not, so it mixes two states. Every gate is still met.
- **Suggested fix:** the table below, then change the date, the branch and the source run at the top.
- **Fix time:** 45 minutes
- **Changes what the user sees:** no (document only)

### CQ-R-08 – The open High alert of LightGBM is in no project document

- **Severity:** Medium
- **Where:** `docs/security-report.md:13`; also `docs/quality-report.md:15` and `:137`, `docs/backlog.md`, `docs/known-limits.md:27`
- **Evidence:** `:13` says "**No High and no Medium finding is known.**" `ml/requirements.txt:4` has `lightgbm==4.7.0`; CVE-2026-92786 (High, 7.8) covers all versions up to 4.7.0, has no fixed version, and Dependabot alert 11 is open. A search for "LightGBM" and "92786" in the security report, security checklist, quality report, backlog, known limits and STQA plan finds nothing.
- **Why it matters:** a reader of the release documents gets a statement that is no longer true for the whole repository. It is still true for the product: `pnpm audit` reports 0, and the images hold no Python and no LightGBM.
- **Suggested fix:** say "in the product" in the report and name the alert with its reason. Add one line to the backlog (update when a fixed version exists) and one to the known limits.
- **Fix time:** 20 minutes
- **Changes what the user sees:** no (document only)

### CQ-R-09 – CLAUDE.md and AGENTS.md are behind, and AGENTS.md misses a rule

- **Severity:** Low
- **Where:** `CLAUDE.md:3`, `AGENTS.md:3`, `AGENTS.md:23`
- **Evidence:** both say "Phases 1 to 8 ✅ merged; then B7, Phase 9 and the release". AGENTS.md is a copy of CLAUDE.md with its own names, but commit `f41e672` added the data exception of Phase 9 to CLAUDE.md only. The last commit of AGENTS.md is `9ceff69`.
- **Why it matters:** an assistant that reads AGENTS.md does not know that `private-data/` must never go to Git, nor that no row of Favorita may leave it.
- **Suggested fix:** the table below. Change both files in the same commit.
- **Fix time:** 15 minutes
- **Changes what the user sees:** no

### CQ-R-10 – The main README misses Phase 9 and Ponytail in five places

- **Severity:** Low
- **Where:** `README.md:214`, `:227`, `:231`, `:278`, `:297`, `:312`
- **Evidence:** the folder tree has no `ml/`; the list of CI jobs has no Python job (`ci.yml:424`); the command table has no `pnpm check:imports` (`package.json:36`); the exception of the MVP functions is still described.
- **Why it matters:** it is the first page that a reader opens.
- **Suggested fix:** the table below.
- **Fix time:** 20 minutes
- **Changes what the user sees:** no (document only)

### CQ-R-11 – Installation guide, known limits and index of the documents say nothing of the trained model

- **Severity:** Low
- **Where:** `docs/installation-guide.md:23` and `:99`, `docs/known-limits.md:5` and `:40`, `docs/README.md:22`
- **Evidence:** `apps/api/src/forecast/model/load-model.ts:16` stops the API with "The forecast model file … or set FORECAST_ENGINE=formula to run without the model.", but the table "When something goes wrong" has no such line. The limits of the model are only in the backlog (`:175`, `:177`) and the deviations (`:163`, `:165`). The index has no line for `ml/`.
- **Why it matters:** the way back is documented only in the README, and the known limits page says that it lists everything known.
- **Suggested fix:** the table below.
- **Fix time:** 30 minutes
- **Changes what the user sees:** no (document only)

### CQ-R-12 – Older statements in six other documents

- **Severity:** Low
- **Where:** `docs/stqa-plan.md:15-18`, `docs/performance-report.md:3`, `docs/sdd-deviations.md:156`, `docs/security-checklist.md:46-52`, `docs/ai-usage-log.md:11`, `docs/forecast-backtest.md:169`
- **Evidence:** the STQA plan has no line for the trained model, TC-AI-05, TC-USE-02 or the Python tests. The checklist says "three `overrides`" and "a fourth", while its own table and `pnpm-workspace.yaml:23-41` have six packages in seven overrides. `sdd-deviations.md:156` describes the purge before the change in `:167`.
- **Why it matters:** each one is small, but together they make the reader doubt which state is described.
- **Suggested fix:** the table below.
- **Fix time:** 30 minutes
- **Changes what the user sees:** no (document only)

### CQ-R-13 – The backlog keeps items open for phases that are over

- **Severity:** Low
- **Where:** `docs/backlog.md:161`, `:169`, `:179`, `:215`, `:243`, `:249`, `:253`, `:273`, `:275`, `:296-301`
- **Evidence:** `:161` asks for a ZAP scan as the manager; `.github/workflows/zap.yml:5` and `:187` scan as each of the three roles. `:300-301` ask for updates that are installed (`apps/web/package.json:24`, `:49`, `:59`). `:249`, `:253`, `:273` and `:275` say "Open for Phase 8".
- **Why it matters:** at the release, the backlog must tell what is really still open.
- **Suggested fix:** the table below.
- **Fix time:** 30 minutes
- **Changes what the user sees:** no (document only)

## Documents to correct

Historical texts are not listed: prompt log, plans, old reviews, report notes, dated and "Closed" entries. "Missing" means that a line must be added there. "CI" is the last green run of `main`, [52972850653](https://github.com/midozouari/venzini/actions/runs/52972850653).

| File:line | Wrong words | Right words | Proof |
| --- | --- | --- | --- |
| `CLAUDE.md:3`, `AGENTS.md:3` | "Phases 1 to 8 ✅ merged; then B7, Phase 9 and the release" | Phases 1 to 9 and the Ponytail pass ✅ merged; next, the release 1.0.0 | git log |
| `CLAUDE.md:17`, `AGENTS.md:17` | "Phases 1 to 8 ✅ merged" | Phases 1 to 9 ✅ merged | git log |
| `AGENTS.md:23` | "Never real data." with no exception | Missing: the line "One exception, for Phase 9" of `CLAUDE.md:24` | commit `f41e672` |
| `CLAUDE.md:69-74`, `AGENTS.md:68-73` | The list has no `apps/api`, `ml`, `perf`, `docker` or `scripts` | Missing: these five folders | `git ls-files` |
| `CLAUDE.md:77`, `AGENTS.md:76` | "Demo accounts (fake, mock only)" | The same accounts are in the seeded database, with the `DEMO_PASSWORD` of `.env`; `venzini-demo` is for the demo only | `README.md:254` |
| `CLAUDE.md:119`, `AGENTS.md:118` | "Forecast model version: `fc-sim-1.1.0`" | Fixtures of the demo: `fc-sim-1.1.0`. API: `fc-auto-1.0.0`, which uses `fc-stat-1.0.0` or `fc-ml-1.0.0` | `sdd-deviations.md:161` |
| `README.md:214` | "API contracts, sample data, the mock API, formats and screen logic" | Contracts, sample data, web app, API units, lint rules and the agent guard | `package.json:31` |
| `README.md:227` | "at about 242 kB" | at about 243 kB | `ponytail-report.md:23` |
| `README.md:231` | "**Docker** (the containers) and **Security**" | Missing: **Python** (the tests of `ml/`) | `ci.yml:424` |
| `README.md:276-295` | No line for two commands | Missing: `pnpm check:imports`, `pnpm create-admin` | `package.json:21`, `:36` |
| `README.md:297` | "the older MVP functions above it carry a one-line `MVP baseline P2-T8` exception" | no function is above it, and there is no exception | `backlog.md:214` |
| `README.md:312-347` | No `ml/`; for `scripts/` only `scripts/demo-video/` | Missing: `ml/` (the trained model), `scripts/check-imports.mjs`, `scripts/measure-code.mjs` | `git ls-files` |
| `docs/README.md:22` | No line for the trained model | Missing: `../ml/README.md`, `../ml/models/MODEL-CARD.md`, `../ml/DATA-DICTIONARY.md` | `git ls-files ml` |
| `docs/installation-guide.md:23-29` | No `FORECAST_ENGINE` | Missing: `auto` (default) or `formula`; nothing to change | `.env.example:46` |
| `docs/installation-guide.md:99-108` | No line for the model file | Missing: "The forecast model file …" → restore the file, or `FORECAST_ENGINE=formula` | `load-model.ts:16` |
| `docs/known-limits.md:5-15` | No limit of the trained model | Missing: it learned from UK areas; it needs 84 days in a row with sales; it does not know Ramadan | `backlog.md:175`, `:177`; `sdd-deviations.md:163`, `:165` |
| `docs/known-limits.md:5-15` | No result of the simulation | Missing: in the 28-day simulation Venzini drives many more km than a simple rule | `ai-evaluation.md`, TC-AI-05; `quality-report.md:18` |
| `docs/known-limits.md:27-33` | No line for LightGBM | Missing: CVE-2026-92786, `ml/` only, no fixed version | Dependabot alert 11 |
| `docs/known-limits.md:40` | "90.7% of its lines" | 91.4% | `ponytail-report.md:41` |
| `docs/quality-report.md:3` | "The forecast model changes in Phase 9, so its numbers will be measured again." | Measured again after Phase 9 and Ponytail, with the date and the run | CI |
| `docs/quality-report.md:9` | "98.5%" | 98.4% | CI: 98.43% |
| `docs/quality-report.md:10` | "95.9%" | 96.3% | CI: 96.26% |
| `docs/quality-report.md:11` | "98.6% to 100%, by engine folder" | To take again from the coverage file: not in my evidence | – |
| `docs/quality-report.md:12` | "90.7%" | 91.4% | `ponytail-report.md:41` |
| `docs/quality-report.md:15` | "0" | 0 in the product; 1 High in `ml/` (LightGBM), no fixed version | alert 11, `pnpm audit` |
| `docs/quality-report.md:16` | "8.9%" | 8.8% | `ai-evaluation.md:30` |
| `docs/quality-report.md:24` | "2,308 (232 + 119 + 623 + 1,334)" | 2,395 (240 + 119 + 623 + 1,413) | CI |
| `docs/quality-report.md:26` | "1,695" | 1,729 | CI: 3,142 − 1,413 |
| `docs/quality-report.md:27` | "80" | 81 | `ponytail-report.md:34` |
| `docs/quality-report.md:29` | "20" | 22 | `ponytail-report.md:37` |
| `docs/quality-report.md:22-29` | No Python tests | Missing: 37 passed, 1 skipped (private data) | CI |
| `docs/quality-report.md:31` | "CI run 52535148029" | run [52914426674](https://github.com/midozouari/venzini/actions/runs/52914426674) | `ponytail-report.md:60` |
| `docs/quality-report.md:39` | "98.54% / 95.91% / 99.00% / 98.78%" | 98.43% / 96.26% / 99.05% / 98.66% | CI |
| `docs/quality-report.md:40` | "92.64% / 86.13% / 81.01% / 93.29%" | 91.74% / 85.81% / functions to take from CI / 92.79% | `ponytail-report.md:39` |
| `docs/quality-report.md:41` | "97.28% / 85.63% / 98.75% / 97.88%" | 97.48% / 86.5% / functions to take from CI / 98.09% | `ponytail-report.md:40` |
| `docs/quality-report.md:42` | "89.18% / 85.28% / 89.67% / 90.72%" | 89.74% / 85.3% / functions to take from CI / 91.37% | `ponytail-report.md:41` |
| `docs/quality-report.md:44` | "90.7% of lines (1,663 of 1,833)" | 91.4%; take the count from CI. The folder table (`:46-54`) is older too | `ponytail-report.md:41` |
| `docs/quality-report.md:65` | "the highest is 10 (`apps/api/scripts/coverage-summary.mjs`…)" | the highest is 10, in several functions | ESLint, metric above |
| `docs/quality-report.md:70` | "674 of 93,005 lines" | 674 of 93,874 lines (still 0.72%, 76 places) | `pnpm dup` |
| `docs/quality-report.md:76-81` | "On `main` it shows 10 bugs and 1 vulnerability"; "In the backlog (CQ-P6-17)" | The 8 `.sort()` and the 2 promises are repaired (P8-T9); read SonarCloud again for the new grades | `backlog.md:221`; no bare text `.sort()` left |
| `docs/quality-report.md:127` | "MAPE 8.9%, bias +2.9%, band 84.1%" | MAPE 8.8%, bias +2.8%, band 83.7% | `ai-evaluation.md:30-32` |
| `docs/quality-report.md:130` | "242 kB of 250 kB" | 243 kB of 250 kB | `ponytail-report.md:23` |
| `docs/quality-report.md:131` | "80 of 80 tests in each" | 81 of 81 | `ponytail-report.md:34` |
| `docs/quality-report.md:135` | "154 plans and 40 forecasts identical" | 154 plans, 40 forecasts, 40 engine forecasts and 104 engine plans | `ponytail-report.md:48` |
| `docs/quality-report.md:137` | "0 open" | 0 open in the product; the LightGBM alert in `ml/` is open | alert 11 |
| `docs/security-report.md:13` | "No High and no Medium finding is known." | … is known in the product. One High alert is open in `ml/` (CVE-2026-92786), no fixed version | alert 11 |
| `docs/security-report.md:41` | "0 High or Critical, 29 Dec 2026" | 0 for the pnpm packages; missing: the Python packages of `ml/` | alert 11 |
| `docs/security-report.md:19-47` | Nothing about the model file | Missing: its SHA-256 is checked at the start of the API | `load-model.ts` |
| `docs/performance-report.md:3` | No word that this was before Phase 9 | Missing: measured with `fc-stat-1.0.0` alone; since then the first network page of a day went from 315 to 423 ms | `ai-evaluation.md:106` |
| `docs/stqa-plan.md:3` | "the Venzini v1 backend" | Venzini v1 (API, web app and trained model) | `:36` has a gate of the web app |
| `docs/stqa-plan.md:15-18` | "Phase 3", "Phase 3 / Phase 8", "Phase 8" | now (P3), now (P3, P8), now (P8) | security and performance reports |
| `docs/stqa-plan.md:8-19` | No Python tool | Missing: pytest | `ml/pytest.ini`, `ci.yml:424` |
| `docs/stqa-plan.md:57-63` | Stops at P8 | Missing: P9 (trained model, Python tests, 200 reference cases) and Release (TC-AI-05, TC-USE-02, AC-21) | `ai-evaluation.md`, `quality-report.md:18` |
| `docs/sdd-deviations.md:156` | "when a stored plan has the same forecast model" | Missing: "For `fc-auto` plans, see the P9-T5 row below: every forecast of their days stays." | `:167` |
| `docs/security-checklist.md:46-52` | "so three `overrides` … (a fourth, for `minimatch`, was added after Phase 4)" | Missing: `semver` (P8-T3) and `js-yaml` (P8-T9); six packages, seven overrides | `:60-61`, `pnpm-workspace.yaml:23-41` |
| `pnpm-workspace.yaml:18-20` | "transitive dependencies that Prisma 7.10.1 still pins" | of Prisma, and of the lint and build tools | the same file, `:31-41` |
| `docs/ai-usage-log.md:11` | "Building the MVP (see Phase 2)" | Building the MVP, the v1 and the trained model | prompt log, git log |
| `docs/ai-usage-log.md:56` | "Phase 2 – MVP (Claude Code)" | Phase 2 – MVP and version 1 (Claude Code) | the same |
| `docs/forecast-backtest.md:169` | "To be checked again in Phase 9 on real data." | Checked in P9-T4: the band holds 75.4% of the real sales | `backlog.md:171` |
| `docs/usability/tc-use-02-sentences.md:212` | Line 122, "This screen arrives in Step {…} of the MVP." | Remove, or mark: the page was removed in P8-T9 | `apps/web/src/pages/Placeholder.tsx` deleted in the diff |
| `docs/backlog.md:161` | "Open for P8-T6" | Closed in P8-T6: ZAP runs as each of the three roles | `zap.yml:5`, `:187` |
| `docs/backlog.md:169` | "goes away when it is switched on" | It is on since P9-T5, for the tanks where it was clearly better | `sdd-deviations.md:161-162` |
| `docs/backlog.md:179` | "Open for P8-T9, Ponytail pass" | Closed in P8-T9: the switches stay | `ponytail-report.md:175` |
| `docs/backlog.md:215` | "Before the last runs of Phase 9." | After the release | Phase 9 is merged |
| `docs/backlog.md:243` | "Open for Phase 9" | Open, after the release | the same |
| `docs/backlog.md:249`, `:253` | "Open for Phase 8" | Known limits, accepted | `known-limits.md:13`, `:31` |
| `docs/backlog.md:273`, `:275` | "Open for Phase 8" | Open, after the release (or decide now) | Phase 8 is merged |
| `docs/backlog.md:255`, `:257`, `:261`, `:263`, `:265` | "CQ-P5-03).:**" and four more like it | "CQ-P5-03):**", with the bracket opened, as in `:267` | the lines themselves |
| `docs/backlog.md:299-301` | Four updates to do | Done: `minimatch` override, `@hookform/resolvers` 7, `jsdom` 31, `jest-dom` 8 | `pnpm-workspace.yaml:34`, `apps/web/package.json:24`, `:49`, `:59` |
| `docs/backlog.md:298` | "Merge #13 (…22 updates)" | To check on GitHub: I did not verify it | – |
| `docs/backlog.md` | No line for LightGBM | Missing: update LightGBM when a fixed version exists | alert 11 |

## Checked and found fine

- **`apps/api/src/forecast`:** small functions, none reaches 9 in complexity. The names follow MOD-FC and the ALG numbers. The token, the setting and `create-engine.ts` keep the choice of the engine in one place. The only wrong comment that I found is CQ-R-01.
- **Business simulation** (`business-baseline.ts`, `business-simulation.ts`, `business-tanks.ts`): it calls the production code and copies no rule of it. `production-input.ts` mirrors `ForecastService.load` on purpose and names its proof, `forecast-input-parity.e2e-spec.ts`.
- **`ml/src`:** the chart, model and test functions that I searched for are all used by a notebook, a script or a test. No clone.
  - Read in full: `features`, `final_test`, `split`, `models`, `saved_model`, `engine_proof`, and the last part of `uk`.
  - Not read line by line: the chart files, `download`, `ecuador`, `area_types`, `explore`, `other_places`, `formula`, `input_cases`, `periods`, `steps`, `windows`.
- **The web pages that Ponytail split:** the splits help. State is in named hooks (`useDecisions`, `useSelectedStation`, `useForecastChoice`, `useFilters`), each part has one job, and the comments that I read match the code. The price is longer lists of properties, as the Ponytail report says.
  - Read in full: approvals, planner page, route list, impact bar, dialogs, planner map, forecast, totals, chart, network, map controls, resources, history, entry panel, stations, login, shell, and the plan handlers of the mock.
  - Not opened: `UsersPage`, `TripsPage`, `NotFound`, `field.tsx`, `table.tsx`, and the other mock handlers.
- **Dead code:** Ponytail removed exports, `PlanDayQuery`, `DayQuery` and the Placeholder page, and I found no reference left in the code. `knip` runs in CI (`ci.yml:71`); I did not run it.
- **Tokens and banned APIs:** no new banned API in the files I read. The one raw color in a component (`PlanMap.tsx:13`, `#FFFDF9` inside the arrow picture) is noted only: I did not check whether it is older than the base.
- **Other clones:** the list of reasons in `plan-reasons.ts:13` and `routing-types.ts:174` is a copy on purpose; the file header says why (Explanation imports nothing from Routing). The clone in `forecast-evaluation.ts:210` and `tc-ai-01-accuracy.spec.ts:59` is 6 lines of test code.
- **New scripts:** `check-imports.mjs` runs in CI. `measure-code.mjs` is run by hand and explained in its header and in the Ponytail report.
- **Generated files:** the model copy in the API is written by `copy:model`, compared with its source by `ml-model-copy.spec.ts`, and its SHA-256 is checked at the start. The fixtures have their own up-to-date test.
- **Documents still right:** README sections 1 to 5, `ponytail-report.md`, `e2e/AC-21.md` (signed), the weak points of the quality report (`:18`), and `sdd-deviations.md:169` (tpl-1.9.0). In `ai-evaluation.md` I saw no wrong number in the parts I compared.
- **Not checked:** the SonarCloud site, the functions coverage of three packages, and the engine lines by folder.
