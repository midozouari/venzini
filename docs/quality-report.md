# Quality report of Venzini v1 (P8-T7)

29 December 2026, branch `phase-8-connect`; the web app's coverage was measured again on branch `web-coverage`. The method is in [stqa-plan.md](stqa-plan.md). Each number names the command or the file it comes from. The forecast model changes in Phase 9, so its numbers will be measured again.

## Summary

| Gate | Threshold | Measured | Met |
| --- | --- | --- | --- |
| API, statements | ≥ 80% | 98.5% | Yes |
| API, branches | ≥ 70% | 95.9% | Yes |
| API engines, lines | ≥ 80% | 98.6% to 100%, by engine folder | Yes |
| Web app, lines (SDD 8.1) | ≥ 70% | 90.7% | Yes |
| Complexity of a function | ≤ 10 | 10 in the API; **34 older functions above** (web, mock, sample data) | API yes, the rest no |
| Duplication | < 3% | 0.94% | Yes |
| Known vulnerabilities, High or Critical | 0 | 0 | Yes |
| Forecast error (MAPE) | ≤ 15% | 8.9% | Yes |

**Weak points:** 34 complex functions from the MVP, and the three tests that need people (TC-USE-01, TC-USE-02, AC-21).

## Tests

| Command | What | Tests |
| --- | --- | --- |
| `pnpm test` | Contracts, sample data, web app, API units | 2,308 (232 + 119 + 623 + 1,334) |
| | Lint rules and the guard of the review agents | 84 |
| `pnpm test:api` | API through HTTP on PostgreSQL | 1,695 |
| `pnpm e2e:real` | Browser, real API; each test in Chrome, Firefox and Edge | 80 |
| `pnpm e2e` | Browser, demo | 88 |
| `pnpm e2e:stack` | The Docker containers | 20 |

Browser counts: CI run [52535148029](https://github.com/midozouari/venzini/actions/runs/52535148029), all passed.

## Coverage

Istanbul, `pnpm test:cov`. The files are `coverage/coverage-summary.json` in each package.

| Package | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| API (`apps/api/src`) | 98.54% | 95.91% | 99.00% | 98.78% |
| Contracts | 92.64% | 86.13% | 81.01% | 93.29% |
| Sample data | 97.28% | 85.63% | 98.75% | 97.88% |
| Web app, without the mock | 89.18% | 85.28% | 89.67% | 90.72% |

**The web app is at 90.7% of lines (1,663 of 1,833); it was at 28.1% at the end of Phase 8.** The mock is not in the product, so it is left out. By folder (lines, before and after):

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

- **API:** the highest is 10 (`apps/api/scripts/coverage-summary.mjs`, in the summary of the CI run). No exception.
- **34 functions have an exception**, all written in the MVP: 19 in the pages and features of the web app, 6 in the mock, 8 in the sample data, 1 in the video script (`grep -rn "eslint-disable.*complexity"`). The highest are the mock's edit handler (43) and, in the product, `LineBandChart` and `Approvals` (29 each), the station form (28) and `Planner` (26).
- **14 of the 19 in the web app have grown since the MVP**, `Planner` the most (18 to 26). An exception hides that, so the true values were measured with `npx eslint apps/web/src --no-inline-config`. To split them is in the [backlog](backlog.md).

## Duplication

`pnpm dup` (jscpd): **819 of 86,871 lines, 0.94%**, in 89 places, tests included. SonarCloud counts 0.2% on the product code of `main`.

## SonarCloud

Public measures of the project, 29 December 2026. **The gate passes on the pull request of Phase 8:** 0 new bugs, 0 new vulnerabilities, 32 new remarks, 97.4% of new code covered (the web app is not counted there).

**On `main` it shows 10 bugs and 1 vulnerability, so its grades are D (reliability) and C (security).** I read all 11:

| What | Where | What it is |
| --- | --- | --- |
| 8 × S2871, `.sort()` without a compare function | Sample data (4), API (2), contracts (1), chart (1) | They sort IDs and dates, which the default order sorts correctly. In the backlog (CQ-P6-17) |
| 2 × S9383, a promise nobody waits for | Login page, mock | In the backlog |
| 1 × S2068, a password in the code | `packages/sample-data/src/master.ts` | The public password of the demo, on purpose |

## Defects and their density

**What is counted.** A defect is wrong behaviour of the product, found after its code was committed: a wrong answer or text, a security weakness, a broken control. The plan was to count GitHub Issues labelled `defect`; there are none. So they are counted from:

- the findings of the phase reviews ([reviews/](reviews/));
- the commits that begin with `fix`;
- the [backlog](backlog.md) and the [prompt log](prompt_log.md), for the few found another way.

**Not counted:** weak or missing tests, readability, documents, CI, the scripts for developers, the differences between the mock and the API, and what a screen did not show yet because it was not built (the list `no_longer_served`). A defect with two sources counts once.

**Lines:** production code without tests, empty lines and comments, 29 December 2026.

| Module | Lines | Defects | Per 1,000 lines | Which |
| --- | --- | --- | --- | --- |
| Web app without the mock | 9,542 | 17 | 1.8 | Mock worker lost after a pause (Entry 8); two quick filters in the history (Entry 18); CQ-P7-01; hours rounded up to 24, a missing reason, a rejected station "tomorrow" (backlog, P5-T6 and P6); focus, landmark, table and forecast request (065dc5c); drag by keyboard (0d7fc6b, 1d90722); trembling button (7c2bb75); blur (d9752a3); a sentence of 34 words (P8-T7); a partly served station called "not served today" (P8-T2); CQ-P8-02 |
| API, routing | 4,697 | 3 | 0.6 | SEC-P6-03 (queue), SEC-P6-04, time limit that began too late (P8-T6) |
| API, forecast | 1,632 | 2 | 1.2 | SEC-P5-01 (fixed in Entry 143), SEC-P5-02 (accepted limit) |
| API, core | 1,079 | 5 | 4.6 | SEC-P3-01, SEC-P6-02, SEC-P6-03 (queries), transaction limits (P8-T6), SEC-P8-05 |
| API, decision | 885 | 1 | 1.1 | QA-P7-04 |
| API, edit | 837 | 1 | 1.2 | SEC-P7-01 (accepted limit) |
| API, resources | 835 | 1 | 1.2 | QA-P4-01 |
| API, admin | 822 | 0 | 0.0 | None found |
| API, auth | 776 | 3 | 3.9 | SEC-P6-01, SEC-P8-02, login ending with `\\` (44242e0) |
| API, data | 751 | 0 | 0.0 | None found |
| API, explanation | 552 | 1 | 1.8 | A sentence of 30 and 36 words (P8-T7) |
| API, risk | 481 | 0 | 0.0 | None found |
| API, cost | 78 | 0 | 0.0 | None found |
| Database: migrations and seed | 1,010 | 2 | 2.0 | SEC-P7-02, temporary tables (de8a40a) |
| Contracts | 1,708 | 4 | 2.3 | Impossible dates (5bbfcb3), SEC-P6-05, SEC-P7-03, QA-P7-03 |
| Sample data | 6,013 | 1 | 0.2 | Levels of SC-07 and SC-08 (101b0c5) |
| Docker and nginx | 139 | 4 | 28.8 | SEC-P2-01, migrate image (d8c32d1), SEC-P8-01, `no-store` (0443f1a) |
| **Total** | **31,837** | **45** | **1.4** | |

- **The smaller the module, the less its density says:** Docker has 4 defects in 139 lines.
- The web app has the most defects, and had the weakest unit tests until the coverage build after Phase 8. Most were found when it met the real API and when the browser tests were written (Phase 8).
- The routing engine is the largest module of the API and has few defects; its plans are also checked by a separate validator.
- The count is a minimum: a bug repaired in the same commit as its code leaves no trace.

## ISO/IEC 25010

| Characteristic | Measure | Result | Source |
| --- | --- | --- | --- |
| Functional suitability | UC-01 to UC-11 in the browser on the real API | All pass, 3 browsers | CI, jobs E2E |
| | Forecast on 1,079 held-back days | MAPE 8.9%, bias +2.9%, band 84.1% | [ai-evaluation.md](ai-evaluation.md) |
| Performance efficiency | 20 users, 4 hours | 20 requests/s, p95 183 ms, 0 errors | [performance-report.md](performance-report.md) |
| | Limit | About 30 requests/s, between 20 and 40 users | same |
| | Largest page | 242 kB of 250 kB | `pnpm size` |
| Compatibility | Chrome, Firefox, Edge | 80 of 80 tests in each | CI, jobs E2E |
| Interaction capability (usability) | Accessibility (Lighthouse, 4 pages) | 100 of 100 | CI, job E2E (Chrome) |
| | Sentences under 25 words (TC-USE-02) | Checked by tests, except one refusal that can reach 33 words (ERR-PLAN-03, [backlog](backlog.md)); **the words still have to be read** | [list](usability/tc-use-02-sentences.md) |
| | 4 of 5 people succeed (TC-USE-01) | **Not done**: decided on 31 December 2026, a known limit; the guide and the sheets are ready | [guide](usability/tc-use-01-guide.md) |
| Reliability | 4 hours without interruption | 0 restarts, 0 errors | [performance-report.md](performance-report.md) |
| | Same data, same plan | 154 plans and 40 forecasts identical | `pnpm check:same` |
| Security | 27 items | 7 fixed, 16 verified, 4 don't apply, 0 open | [security-report.md](security-report.md) |
| | Findings of High or Medium level | 0 open | same |
| Maintainability | Coverage, complexity, duplication, defects | Above | This report |
| Flexibility (portability) | One command starts it | Windows and Linux; **macOS not tried** | CI, job Docker |
| | 100 stations instead of 20 | A plan in 0.5 s (p95) | [performance-report.md](performance-report.md) |
| Safety | Nothing is dispatched without a person | Tests of the decisions; no equipment control exists | `approvals.spec.ts`, SRS §20 |

The names are those of the 2023 edition, with the 2011 names in brackets.
