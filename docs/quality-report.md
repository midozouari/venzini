# Quality report of Venzini v1 (P8-T7)

First written on 29 December 2026 (P8-T7); **measured again on 31 December 2026** for version 1.0.0, after Phase 9 and the Ponytail pass. The method is in [stqa-plan.md](stqa-plan.md). Each number names the command or the file it comes from. "The CI run" is [52990937911](https://github.com/midozouari/venzini/actions/runs/52990937911): `main`, commit db9a7b4, the demo in the three browsers too. A table with another date says so.

## Summary

| Gate | Threshold | Measured | Met |
| --- | --- | --- | --- |
| API, statements | ≥ 80% | 98.4% | Yes |
| API, branches | ≥ 70% | 96.3% | Yes |
| API engines, lines | ≥ 80% | 98.6% to 100%, by engine folder | Yes |
| Web app, lines (SDD 8.1) | ≥ 70% | 91.4% | Yes |
| Complexity of a function | ≤ 10 | 10; no function above, no exception | Yes |
| Duplication | < 3% | 0.72% | Yes |
| Known vulnerabilities, High or Critical | 0 | 0 in the product. 1 High in the Python tools of `ml/` (LightGBM), without a corrected version: [security report](security-report.md) | Yes, for the product |
| Forecast error (MAPE) | ≤ 15% | 8.8% | Yes |

**Weak points:** in the 28-day simulation Venzini drives many more km than a simple rule ([TC-AI-05](ai-evaluation.md)), and macOS was not tried. The two tests that need people are done: the sentences were read (TC-USE-02) and AC-21 is signed, 31 December 2026.

## Tests

| Command | What | Tests |
| --- | --- | --- |
| `pnpm test` | Contracts, sample data, web app, API units | 2,429 (240 + 119 + 623 + 1,447), and 84 for the lint rules and the agent guard |
| | Lint rules and the guard of the review agents | 84 |
| `pnpm test:api` | API through HTTP on PostgreSQL | 1,729 |
| `pnpm e2e:real` | Browser, real API; each test in Chrome, Firefox and Edge | 81 |
| `pnpm e2e` | Browser, demo | 88 |
| `pnpm e2e:stack` | The Docker containers | 22 |
| `python -m pytest ml` | The trained model and its data ([ml/README.md](../ml/README.md)) | 39 (in CI 38: one needs the private data and is skipped) |

All the numbers come from the CI run. All passed. In Firefox, one of the 88 tests of the demo is skipped: it needs tools that only Chrome and Edge have.

## Coverage

Istanbul, `pnpm test:cov`, the CI run. The files are `coverage/coverage-summary.json` in each package.

| Package | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| API (`apps/api/src`) | 98.43% | 96.26% | 99.05% | 98.66% |
| Contracts | 91.74% | 85.81% | 79.26% | 92.79% |
| Sample data | 97.48% | 86.50% | 98.91% | 98.09% |
| Web app, without the mock | 89.74% | 85.24% | 90.95% | 91.37% |

**The web app is at 91.4% of lines (1,737 of 1,901); it was at 28.1% at the end of Phase 8.** The mock is not in the product, so it is left out. The tests written for it, by folder (lines before and after them, 29 December 2026):

| Folder | Before | After | Folder | Before | After |
| --- | --- | --- | --- | --- | --- |
| `lib` (formats, time) | 100% | 100% | `api` (client) | 52.4% | 97.8% |
| `features/resources` | 96.0% | 100% | `components/ui` | 50.6% | 97.4% |
| `features/charts` | 75.9% | 96.6% | `stores` | 47.1% | 70.6% |
| `features/history` | 67.1% | 100% | `features/admin` | 30.8% | 100% |
| `features/planner` | 27.2% | 91.5% | `app` (shell, routes) | 21.7% | 90.8% |
| `features/forecast` | 11.4% | 100% | `pages` | 8.5% | 96.3% |
| `features/network` | 0% | 94.5% | `features/dev`, `main.tsx` | 0% | 0% |

- **How:** 119 new tests open the real app (routes, guards and shell) on the mock API, click as a user does, and check what is shown and what is sent. Eight breaks made on purpose in the product each turned the right test red.
- **Not covered, and still counted:** the developer toolbar (`features/dev`, demo only) and the start file `main.tsx`.
- **What these tests can't see:** the layout. jsdom has none, so the markers of the maps are checked, but not where they are drawn; for the drags, the test itself places the cards. The browser tests check both.
- **The gate:** 70% of lines (SDD 8.1), 89% of statements, 85% of branches (`apps/web/vitest.config.ts`), checked by `pnpm test:cov` and in CI.

## Complexity

ESLint rule `complexity`, limit 10 for each function (`pnpm lint`).

- **No function of the project is above 10, and no exception is left** (P8-T9). Several are at 10. Before the Ponytail pass there were 34, the highest 43: see the [Ponytail report](ponytail-report.md).

## Duplication

`pnpm dup` (jscpd): **674 of 94,079 lines, 0.72%**, in 76 places, tests included. SonarCloud counts 0.1% on the product code of `main`.

## SonarCloud

Public measures of `main`, 31 December 2026: **0 bugs, 1 vulnerability, 251 remarks. The grades are A (reliability), C (security) and A (maintainability).**

- **The vulnerability** (S2068, a password in the code) is the public password of the demo in `packages/sample-data/src/master.ts`, on purpose.
- **Repaired in P8-T9:** the 10 bugs of 29 December, 8 `.sort()` without a compare function (S2871) and 2 promises that nobody waits for (S9383).

## Defects and their density

**What is counted.** A defect is wrong behaviour of the product, found after its code was committed: a wrong answer or text, a security weakness, a broken control. The plan was to count GitHub Issues labelled `defect`; there are none. So they are counted from:

- the findings of the phase reviews ([reviews/](reviews/));
- the commits that begin with `fix`;
- the [closed points of the backlog](backlog-closed.md) and the [prompt log](prompt_log.md), for the few found another way.

**Not counted:** weak or missing tests, readability, documents, CI, the scripts for developers, the differences between the mock and the API, and what a screen did not show yet because it was not built (the list `no_longer_served`). A defect with two sources counts once.

**Lines:** production code without tests, empty lines and comments, 31 December 2026 (`node scripts/measure-code.mjs`; the SQL and Docker files are counted apart).

| Module | Lines | Defects | Per 1,000 lines | Which |
| --- | --- | --- | --- | --- |
| Web app without the mock | 10,427 | 18 | 1.7 | Mock worker lost after a pause (Entry 8); two quick filters in the history (Entry 18); CQ-P7-01; hours rounded up to 24, a missing reason, a rejected station "tomorrow" (backlog, P5-T6 and P6); focus, landmark, table and forecast request (065dc5c); drag by keyboard (0d7fc6b, 1d90722); trembling button (7c2bb75); blur (d9752a3); a sentence of 34 words (P8-T7); a partly served station called "not served today" (P8-T2); CQ-P8-02; a key pressed just after another fuel or station was lost (902af36) |
| API, routing | 4,726 | 4 | 0.8 | SEC-P6-03 (queue), SEC-P6-04, time limit that began too late (P8-T6), missing data not named on an empty database (d019227) |
| API, forecast | 2,262 | 2 | 0.9 | SEC-P5-01 (fixed in Entry 143), SEC-P5-02 (accepted limit) |
| API, core | 1,146 | 5 | 4.4 | SEC-P3-01, SEC-P6-02, SEC-P6-03 (queries), transaction limits (P8-T6), SEC-P8-05 |
| API, decision | 901 | 1 | 1.1 | QA-P7-04 |
| API, edit | 822 | 1 | 1.2 | SEC-P7-01 (accepted limit) |
| API, resources | 834 | 1 | 1.2 | QA-P4-01 |
| API, admin | 955 | 0 | 0.0 | None found |
| API, auth | 775 | 3 | 3.9 | SEC-P6-01, SEC-P8-02, login ending with `\\` (44242e0) |
| API, data | 756 | 0 | 0.0 | None found |
| API, explanation | 616 | 1 | 1.6 | A sentence of 30 and 36 words (P8-T7) |
| API, risk | 465 | 0 | 0.0 | None found |
| API, cost | 78 | 0 | 0.0 | None found |
| Database: migrations and seed | 1,158 | 3 | 2.6 | SEC-P7-02, temporary tables (de8a40a), the daily purge deleted forecasts still in use (2a4e0db) |
| Contracts | 1,734 | 4 | 2.3 | Impossible dates (5bbfcb3), SEC-P6-05, SEC-P7-03, QA-P7-03 |
| Sample data | 5,949 | 1 | 0.2 | Levels of SC-07 and SC-08 (101b0c5) |
| Docker and nginx | 140 | 5 | 35.7 | SEC-P2-01, migrate image (d8c32d1), SEC-P8-01, `no-store` (0443f1a), nginx had too few connections in a flood (7d67ae0) |
| **Total** | **33,744** | **49** | **1.5** | |

- **The smaller the module, the less its density says:** Docker has 5 defects in 140 lines.
- The web app has the most defects, and had the weakest unit tests until the coverage build after Phase 8. Most were found when it met the real API and when the browser tests were written (Phase 8).
- The routing engine is the largest module of the API and has few defects; its plans are also checked by a separate validator.
- The count is a minimum: a bug repaired in the same commit as its code leaves no trace.

## ISO/IEC 25010

| Characteristic | Measure | Result | Source |
| --- | --- | --- | --- |
| Functional suitability | UC-01 to UC-11 in the browser on the real API | All pass, 3 browsers | CI, jobs E2E |
| | Forecast on 1,079 held-back days | MAPE 8.8%, bias +2.8%, band 83.7% | [ai-evaluation.md](ai-evaluation.md) |
| Performance efficiency | 20 users, 4 hours | 20 requests/s, p95 183 ms, 0 errors | [performance-report.md](performance-report.md) |
| | Limit | About 30 requests/s, between 20 and 40 users | same |
| | Largest page | 243 kB of 250 kB (the planner), before the map library | `pnpm size` |
| | The 4 images, compressed (what is downloaded) | web 9 MB, api 81 MB, api-migrate 213 MB, cert 7 MB | `docker image ls` |
| Compatibility | Chrome, Firefox, Edge | 81 of 81 tests in each | CI, jobs E2E |
| Interaction capability (usability) | Accessibility (Lighthouse, 4 pages) | 100 of 100 | CI, job E2E (Chrome) |
| | Sentences under 25 words (TC-USE-02) | Checked by tests, except one refusal that can reach 33 words (ERR-PLAN-03, [backlog](backlog.md)); the words were read on 31 December 2026 | [list](usability/tc-use-02-sentences.md) |
| Reliability | 4 hours without interruption | 0 restarts, 0 errors | [performance-report.md](performance-report.md) |
| | Same data, same plan | 154 plans, 40 forecasts, 40 engine forecasts and 104 engine plans identical | `pnpm check:same` |
| Security | 27 items | 7 fixed, 16 verified, 4 don't apply, 0 open | [security-report.md](security-report.md) |
| | Findings of High or Medium level | 0 open in the product; the LightGBM alert in `ml/` is open | same |
| Maintainability | Coverage, complexity, duplication, defects | Above | This report |
| Flexibility (portability) | One command starts it | Windows and Linux; **macOS not tried** | CI, job Docker |
| | 100 stations instead of 20 | A plan in 0.5 s (p95) | [performance-report.md](performance-report.md) |
| Safety | Nothing is dispatched without a person | Tests of the decisions; no equipment control exists | `approvals.spec.ts`, SRS §20 |

The names are those of the 2023 edition, with the 2011 names in brackets.
