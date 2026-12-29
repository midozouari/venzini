# Review metrics by phase

Written by `/phase-review`: one row per agent per run.

| Phase | Agent | Date | Commit | Metrics |
| ----- | ----- | ---- | ------ | ------- |
| 2 | firewall | 03 Dec 2026 | 342c795 | Findings by severity: High 0 / Medium 0 / Low 2; Secrets found: 0 |
| 2 | nitpick | 03 Dec 2026 | 342c795 | Statements %: 88.64% (445 / 502); Branches %: 79.01% (192 / 243); Defects found: 9 (0 High, 1 Medium, 8 Low) |
| 2 | tidy | 03 Dec 2026 | 342c795 | Highest complexity: 33, `buildDataset` (inline exception, CQ-P2-01); highest without exception 10, `calendarDay`; Duplication %: 0.00% on the phase source (API tests 2.18%, whole `apps` + `packages` 0.90%); Findings: 8 (1 High, 1 Medium, 6 Low) |
| 2 | captain-drop | 03 Dec 2026 | 342c795 | Blockers: 0; Total findings: 17; Verdict: Ready to merge |
| 2 | scribble | 03 Dec 2026 | 342c795 | notes: Phase 2 section appended (drafted by scribble; its write was refused by Claude Code's subagent rule, so the main session copied it in on the user's OK); feeds: database design, sample data and seeding, backend architecture, testing and quality, review process |
| 3 | firewall | 04 Dec 2026 | bee9f9a | Findings by severity: High 0 / Medium 0 / Low 3; Secrets found: 0 |
| 3 | nitpick | 04 Dec 2026 | bee9f9a | Statements %: 94.42; Branches %: 89.89; Defects found: 0 |
| 3 | tidy | 04 Dec 2026 | bee9f9a | skipped on purpose (slim review; SonarQube and jscpd in CI cover cleanup and duplication) |
| 3 | captain-drop | 04 Dec 2026 | bee9f9a | Blockers: 0; Total findings: 5; Verdict: Ready to merge |
| 3 | scribble | 04 Dec 2026 | bee9f9a | notes: Phase 3 section appended; feeds: backend architecture, security design, testing and quality, CI/CD and DevOps, SDD deviations and decisions, review process |
| 4 | firewall | 09 Dec 2026 | e2e9168 | Findings by severity: High 0 / Medium 0 / Low 0; Secrets found: 0 |
| 4 | nitpick | 09 Dec 2026 | e2e9168 | Statements %: 95.41; Branches %: 91.74; Defects found: 2 |
| 4 | tidy | 09 Dec 2026 | e2e9168 | Highest complexity: 7: `nextTrip` and `checkTimes` (`apps/api/src/resources/trip.rules.ts`) and the transaction callback in `ResourceService.writeVersion`. The two MVP mock handlers in `apps/web/src/mocks/handlers/resources.ts` are both at 17 under their existing `MVP baseline P2-T8` exceptions (2 exceptions, see CQ-P4-01); Duplication %: 0.69% (23 of 3,327 lines, 2 clones) on the phase's source: `apps/api/src/resources`, `core/prisma/day-lock.ts`, `core/validation`, `data/dates.ts`, `testing/sm-03.ts`, mock `handlers/resources.ts` and `util.ts`, contracts `common.ts` and `resources.ts`, `sample-data/src/parity`. The phase's API and mock tests: 0.44% (15 of 3,421 lines, 2 clones); Findings: 5 |
| 4 | captain-drop | 09 Dec 2026 | e2e9168 | Blockers: 0; Total findings: 8 (after duplicates removed); Verdict: Ready to merge |
| 4 | scribble | 09 Dec 2026 | e2e9168 | notes: Phase 4 section appended; feeds: backend architecture, database design, API design and contracts, testing and quality, SDD deviations and decisions, review process |
| 5 | firewall | 23 Dec 2026 | b5083b9 | Findings by severity: High 0 / Medium 0 / Low 2; Secrets found: 0 |
| 5 | nitpick | 23 Dec 2026 | b5083b9 | Statements %: 96.44% (API, 1,953 of 2,025); Branches %: 92.46% (API, 1,043 of 1,128); Defects found: 7 (1 Medium, 6 Low) |
| 5 | tidy | 23 Dec 2026 | b5083b9 | Highest complexity: 10: `evaluate` (`apps/api/test/ai/forecast-evaluation.ts:77`), at the limit of 10. In production source the highest is 8: `ForecastService.totals` (`forecast.service.ts:149`) and `holidayFactor` (`engine/stat/factors.ts:90`); Duplication %: 0.12% (12 of 9,636 lines, 1 clone) across `apps/api/src/{forecast,risk,data,testing}` and `packages/contracts/src` (88 files). Test tooling and the phase's e2e specs: 1.19% (39 of 3,266 lines, 5 small clones); Findings: 9 |
| 5 | captain-drop | 23 Dec 2026 | b5083b9 | Blockers: 0; Total findings: 17 (after duplicates removed; 18 reported); Verdict: Ready to merge |
| 5 | scribble | 23 Dec 2026 | b5083b9 | notes: Phase 5 section appended; feeds: forecasting and AI design, risk and prioritisation, backend architecture, API design and contracts, explainability, database design, testing and quality, SDD deviations and decisions, review process |
| 6 | firewall | 25 Dec 2026 | bee7777 | Findings by severity: High 0 / Medium 0 / Low 4; Secrets found: 0 |
| 6 | nitpick | 25 Dec 2026 | bee7777 | Statements %: 97.58% (3,589 / 3,678); Branches %: 93.96% (1,791 / 1,906); Defects found: 6 (0 High, 2 Medium, 4 Low) |
| 6 | tidy | 25 Dec 2026 | bee7777 | Highest complexity: 10, at the limit of 10: `Construction.search` (`apps/api/src/routing/engine/construction.ts:184`). Five more new production functions are also at 10: `missingResources` (`preflight.ts:62`) and, in `plan-validator.ts`, the stop callback of `checkTimes` (:228), `checkComplete` (:469), `checkFallbacks` (:488) and `checkRouteCosts` (:551). Known "MVP baseline P2-T8" exceptions: 35; Duplication %: 1.19% (494 of 41,486 lines, 49 clones) over the changed folders of `apps/api/src`, `apps/api/test`, `packages/contracts/src`, `packages/sample-data/src` and `apps/web/src/mocks`. `apps/api/src/routing` alone: 0.67% (48 of 7,146 lines, 6 clones, all in spec files); Findings: 17 (2 Medium, 15 Low) |
| 6 | captain-drop | 25 Dec 2026 | bee7777 | Blockers: 0; Total findings: 26 (after duplicates removed; 27 reported); Verdict: Ready to merge |
| 6 | scribble | 25 Dec 2026 | bee7777 | notes: Phase 6 section appended; feeds: routing and optimisation, allocation and cost, backend architecture, API design and contracts, database design, explainability, testing and quality, performance, SDD deviations and decisions, review process |
| 7 | firewall | 27 Dec 2026 | 23f9e42 | Findings by severity: High 0 / Medium 0 / Low 3; Secrets found: 0 |
| 7 | nitpick | 27 Dec 2026 | 23f9e42 | Statements %: 98.29% (4,783 / 4,866); Branches %: 95.28% (2,343 / 2,459); Defects found: 5 (0 High, 2 Medium, 3 Low) |
| 7 | tidy | 27 Dec 2026 | 23f9e42 | Highest complexity: Code under the lint limit: 10, at the limit of 10: `checkPlan` (`apps/api/src/routing/plan-write.ts:17`), new. Also at 10 in the routing module: `checkQuantity`, `checkFallbacks`, `checkRouteCosts`, `search`, `missingResources`. Under an exception: 43, the mock's API-13 handler (`apps/web/src/mocks/handlers/plans.ts:419`), whose comment says 40 (CQ-P7-02). Known "MVP baseline P2-T8" exceptions: 35; Duplication %: 1.07% (632 of 58,833 lines, 66 clones) over the changed folders of `apps/api/src`, `apps/api/test`, `packages/contracts/src`, `packages/sample-data/src`, `apps/web/src/mocks` and `apps/web/src/features/planner`. `decision`, `edit`, `routing`, `explanation` and `cost` of `apps/api/src` alone: 0.49% (72 of 14,775 lines, 9 clones); Findings: 14 (3 Medium, 11 Low) |
| 7 | captain-drop | 27 Dec 2026 | 23f9e42 | Blockers: 0; Total findings: 22 (22 reported, no duplicates); Verdict: Ready to merge |
| 7 | scribble | 27 Dec 2026 | 23f9e42 | notes: Phase 7 section appended; feeds: human oversight and decision support, routing and optimisation, backend architecture, API design and contracts, database design, explainability, security and audit, testing and quality, performance, SDD deviations and decisions, review process |
| 8 | firewall | 29 Dec 2026 | 6a0c06e | Whole application (P8-T6): Findings by severity: High 0 / Medium 0 / Low 4 (all fixed); Secrets found: 0 |
| 8 | firewall | 29 Dec 2026 | 474f7ac | Only the changes since 6a0c06e: Findings by severity: High 0 / Medium 0 / Low 2; Secrets found: 0 |
| 8 | nitpick | 29 Dec 2026 | 474f7ac | Statements %: API 98.52% (4,817 / 4,889), web app 28.57%; Branches %: API 95.79% (2,368 / 2,472), web app 21.40%; Defects found: 6 (0 High, 2 Medium, 4 Low) |
| 8 | tidy | 29 Dec 2026 | 474f7ac | Highest complexity: 10 without an exception; 43 under an exception (the mock's API-13 handler); Duplication %: 0.94% (819 of 86,871 lines, 89 clones); Findings: 10 (1 Medium, 9 Low) |
| 8 | captain-drop | 29 Dec 2026 | 474f7ac | Blockers: 0; Total findings: 18 (18 reported, no duplicates); Verdict: Ready to merge |
| 8 | scribble | 29 Dec 2026 | 474f7ac | notes: Phase 8 section appended; feeds: system integration, deployment and DevOps, testing and quality, performance, security, usability and acceptance, SDD deviations and known limits, review process |
