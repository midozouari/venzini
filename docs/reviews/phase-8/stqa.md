# STQA review – Phase 8 (Connect, test, deliver)

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| nitpick | 8 | 29 Dec 2026 | 474f7ac |

| Metric | Value |
| ------ | ----- |
| Statements % | API 98.52% (4,817 / 4,889); web app 28.57% |
| Branches % | API 95.79% (2,368 / 2,472); web app 21.40% |
| Defects found | 6 (0 High, 2 Medium, 4 Low) |

**Where the numbers come from.** By the user's decision, no test suite, build or Docker command was run for this review.

- **API:** CI run 52535148029, commit 455a1b5, as given by the main session. The three API spec files changed in e1ebbbb are not in that run.
- **Web app:** measured by the main session at 474f7ac. `apps/web/coverage/coverage-summary.json` on disk is from an earlier configuration, with the mock: 1,264 of 2,600 lines (48.61%). Without its 14 mock files (749 of 768 lines), it gives 515 of 1,832, so 28.11%: the reported value is confirmed. The statement and branch values were not recalculated.

## Gates

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| API statements | ≥ 80% | 98.52% | pass |
| API branches | ≥ 70% | 95.79% | pass |
| Engine lines (`src/**/engine/**`) | ≥ 80% | 98.61% to 100% by folder | pass |
| Web app lines (SDD 8.1) | ≥ 70% | 28.11% (515 / 1,832) | **fail**; the gate held in CI is 28% (QA-P8-01) |
| Complexity | ≤ 10 per function | lint not run here; 34 exceptions counted, all marked "MVP baseline P2-T8" | pass for the API; the exceptions are older |
| Duplication | < 3% | measured by tidy, see `code-quality.md`; the quality report gives 0.94% | – |
| Vulnerabilities | 0 High or Critical | 0, from `docs/security-report.md` | pass; the full ZAP scan is not complete (item 26 open) |
| Forecast MAPE, bias, band | ≤ 15%, ≤ 5%, ≥ 75% | 8.9%, +2.9%, 84.1% (`docs/ai-evaluation.md:30-32`) | pass |

## Techniques used

| Technique | Used? | Example test |
| --------- | ----- | ------------ |
| Equivalence partitioning | yes | `e2e/real/access.spec.ts:67` (each role on every address, and the API behind it) |
| Boundary value analysis | yes | `e2e/real/plan.spec.ts:229` (the maximum, then 1 L more); `e2e/real/uncertain.spec.ts:87` (23, 24, 72, 73 h) |
| Decision tables | yes | `csrf.guard.spec.ts:7` (method × header) |
| State transitions | yes | `e2e/real/decide.spec.ts:10` (one approval, then the rest: decided and locked) |
| Use cases | yes | UC-01 to UC-11 in `e2e/real`, on the real API |
| Statement and branch coverage | yes | the gates above; the web app is measured for the first time |
| Gray box, database-aware | yes | `database-time-limit.e2e-spec.ts:22` (locked tables, every row compared) |
| Races | yes | `e2e/real/two-managers.spec.ts:67` |
| Failure and recovery | yes | `e2e/stack/recovery.spec.ts:8`, `e2e/real/session.spec.ts:95` |
| Accessibility | yes | `e2e/real/a11y.spec.ts` (axe on pages and dialogs), `e2e/lighthouse/pages.spec.ts:31` |
| Load, stress, spike, soak | yes | `perf/venzini.js`; results are reported, targets are not asserted (QA-P8-02) |
| Full ZAP scan | yes, not complete | 20 of 21 parts; the last one is running again |

What the plan places in P8 is present. Still open, and written as open in the documents: TC-USE-01, the reading of TC-USE-02 and the signature of AC-21 need people; TC-AI-05 is planned for Phase 9.

## Findings

### QA-P8-01 – The web app has 28.1% of its lines covered; SDD 8.1 asks for 70%

- **Severity:** Medium
- **Where:** `apps/web/vitest.config.ts:19`
- **Evidence:** `thresholds: { lines: 28, statements: 28, branches: 21 }`. In the quality report, `pages` has 8.5% of lines, `features/forecast` 11.4%, `features/planner` 27.2% and `features/network` 0%.
- **Why it matters:** a gate of the SDD is not met. The browser tests open these pages, but nobody knows how many lines they reach. The shortfall is declared openly (`docs/quality-report.md:44`, `docs/sdd-deviations.md:152`, `docs/backlog.md:195`), and the gate stops a fall.
- **Suggested fix:** keep it in the backlog, and raise the gate with each new test. Start with the planner, the approvals and the network page.

### QA-P8-02 – The speed tests name a target but cannot fail on it

- **Severity:** Medium
- **Where:** `e2e/perf/pages.spec.ts:40`, `:53`, `:148`; `perf/venzini.js:87`, `:305`, `:319`
- **Evidence:**
  - "TC-PERF-03: 20 new plans, each within 10 s" and "TC-PERF-02: … 95% within 3 s" only call `report(…)`, which prints and writes the times. The target is a text and is never compared. TC-PERF-01 does the same.
  - `apps/api/test/perf/plan-speed.perf.ts:2` (NFR-19, NFR-24) says "reported and not asserted".
  - In k6 the only threshold is `rate<0.5`, so the smoke test of each pull request stays green with up to half of its requests failing. The `check(…)` calls of the `limits` and `slow` scenarios have no threshold on `checks`, so a wrong count does not make the run fail either.
- **Why it matters:** the tests check less than their names say. The measured values are far under the targets (at most 100 ms, 968 ms and 773 ms), so no result is wrong today. A later slowdown, for example after the new model of Phase 9, would stay green.
- **Suggested fix:** after `report(…)`, assert the p95 and the maximum against the NFR. In k6, add `checks: ['rate==1']` and a low error limit for `smoke`. Keep the times of stress and spike as reports.

### QA-P8-03 – One message still passes 25 words, and two files say that it is checked

- **Severity:** Low
- **Where:** `packages/contracts/src/sentence-length.test.ts:32`; `docs/usability/tc-use-02-sentences.md:8`; `apps/api/src/explanation/plan-reasons.ts:81`
- **Evidence:** the test fills `{constraint}` with `x`, because the API "has its own check of the full sentence (plan-reasons.spec.ts)". That file checks the length for TPL-UNS-01 (`:63`) and `dayRefusal` (`:130`), never for `fixedRefusalText` (`:144-160`). With one station, "No feasible plan with these quantities: ST014 Petrol 95 7,000 L: the delivery needs 11,700 L, but the tankers of WH-RIV have at most 11,500 L left." has 27 words. The rejection text with the same reason has 33. The sheet says that this happens only for "several quantities at once"; the backlog (`:197`) rightly says that one station is enough.
- **Why it matters:** NFR-09 and SDD 5.9.8 are not met for this message, and `docs/quality-report.md:132` says "Checked by tests" without the exception. The defect itself is already in the backlog.
- **Suggested fix:** correct the comment, the sheet and the row of the quality report. When the text is shortened, add `fixedRefusalText` with the longest reason to the length check.

### QA-P8-04 – Two checks of the forecast page can pass without checking anything

- **Severity:** Low
- **Where:** `e2e/real/network.spec.ts:76-77`, `:85`
- **Evidence:** `.catch(() => null); if (diesel) await expect(main)…`: when no Diesel answer comes, the check is skipped and the test stays green. Then `await expect(page.getByRole('region', { name: /forecast total/ })).not.toHaveCount(1)` is also true with 0 regions, so an empty "By warehouse" page passes.
- **Why it matters:** the test is named "the forecast pages show the answers of the API". The warehouse totals are well checked in `forecast.spec.ts:61-63` and `:90`, so the second gap is small.
- **Suggested fix:** remove the `catch` and the `if`, choosing a station that sells Diesel. Use `toHaveCount(3)` as in `forecast.spec.ts`.

### QA-P8-05 – The defect count leaves out defects that fit its own definition

- **Severity:** Low
- **Where:** `docs/quality-report.md:85`, `:97`, `:114`
- **Evidence:** a defect is "a wrong answer or text" found after its code was committed, and the backlog is a source. The web row counts the rejected station that read "tomorrow". It does not count the same kind of defect in `docs/backlog.md:223`: a station that receives one of its two fuels read "is not served today", "which is not true for it". `docs/backlog.md:318` (an approved station that is no longer served was not shown) is not named either. Both were closed in P8-T2.
- **Why it matters:** defect density is a metric of the STQA plan, and its source must be complete. The report says that the count is a minimum, but only for bugs repaired in the same commit. The sums of the table are right (42 defects, 31,837 lines).
- **Suggested fix:** add the false sentence, decide on the second item, and correct the web row and the total. Or say why they are not counted.

### QA-P8-06 – The scripts that calculate the reported numbers have no test

- **Severity:** Low
- **Where:** `perf/report.mjs:124` (`recovery`), `:47` (`isError`); `.zap/full-report.mjs:24`; `.zap/full.sh:82-105`
- **Evidence:** the p95, the error count, the recovery time and the pass or fail of the ZAP scan come from these files, and the change has no test for them. `recovery()` was already wrong once: it gave 5 s and 0 s instead of 10 s. The repair (8142f98) changed only `perf/report.mjs`.
- **Why it matters:** the performance and security reports rest on them. SEC-P8-03 was also about a scan that was green without scanning, and its repair has no test.
- **Suggested fix:** put `recovery`, `numbers` and the ZAP decision in functions, with a small test on a few invented rows: a scan at its limit, an answer 5xx, a session that ended, a Medium finding.

## Checked and found fine

- **New API unit tests:** `session.guard.spec.ts`, `session.repository.spec.ts` and the new case of `csrf.guard.spec.ts` compare exact values. They cover the missing address, the missing method and both sides of the optional transaction (QA-P3-02).
- **`sentences.test.ts`:** it reads the real source files and would fail if it found few texts (more than 300 expected). Its limits: a value counts as two words, and a text that starts with a small letter is skipped. I searched the conditional texts of the pages and found no long sentence missed this way.
- **Test counts:** 80 tests in `e2e/real` and 20 in `e2e/stack`, counted from the files, as in the quality report. The unit total adds up (232 + 119 + 504 + 1,333 = 2,188); its parts and the 1,695 API tests were not recounted.
- **Quality report:** the 34 complexity exceptions match (19 web, 6 mock, 8 sample data, 1 video script), and the forecast numbers match `docs/ai-evaluation.md`. The SonarCloud, duplication and page-size values were not checked.
- **Performance report:** the totals agree with each other: 28,647 load requests, 45 answers 429, 287,728 soak requests over the four hours, 26 ms (16%) between the first and the last hour. The files of the runs were not opened.
- **Security report:** the 27 items add up (7 + 15 + 4 + 1), and the 21 parts are listed with the incomplete one named. Item 26 is rightly left open.
- **Tables of section 6 of the plan:** the tests named for UC-01 to UC-11 and for the acceptance criteria exist in `e2e/real`. AC-17 has its measurements, without assertions (QA-P8-02).
- **Isolation:** each real browser test has its own database copy and API process (`e2e/real/fixtures.ts:38`), and there are no retries.
- **Fixed waits:** `e2e/real` has one, a 7 s delay that is the subject of the test (`failures.spec.ts:80`). The waits of `e2e/perf` only set the pace. The 4 s wait of `database-time-limit.e2e-spec.ts:35` lets the plan reach its last step before the second lock.
- **TLS test:** the client lowers its own security level (`outside.spec.ts:117`), so a refusal of TLS 1.0 and 1.1 comes from the server.
- **Lighthouse:** the test asserts 95 for accessibility and checks that each report is for the page asked for, not the login page.
