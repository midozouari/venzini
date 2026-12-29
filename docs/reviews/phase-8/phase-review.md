# Phase review – Phase 8

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| captain-drop | 8 | 29 Dec 2026 | 474f7ac |

| Metric | Value |
| ------ | ----- |
| Blockers | 0 |
| Total findings | 18 (18 reported, no duplicates) |
| Verdict | **Ready to merge** |

## Summary

All three reviews are present (firewall `security.md`, nitpick `stqa.md`, tidy `code-quality.md`), all on `474f7ac`. No
review reports a High finding, and none was raised to blocker. Three findings are "should fix" and 15 are "nice to have".
The four findings of the first security pass (`6a0c06e`, whole application) are fixed and not counted; what was left of two
of them is counted as SEC-P8-05 and SEC-P8-06. No secret was found. Two things are not finished, and the verdict does not
hide them. First, the web app has 28.11% of its lines covered, where SDD 8.1 asks for 70% (QA-P8-01): this gate fails, and
the documents say so. Second, one part of the full ZAP scan (manager pages, run 52583694320) is still running, so
**item 26 of the security checklist is open**. A High or Medium finding in that part would have to be judged before this
verdict can stand. The quickest useful corrections before the merge are the wrong numbers in the quality report
(CQ-P8-01) and the statements in the documents that are not true (QA-P8-03, CQ-P8-03, CQ-P8-04, CQ-P8-07).

## Blockers

None.

## Should fix

| Rank | Original ID(s) | Title | File:line | Suggested fix |
| ---- | -------------- | ----- | --------- | ------------- |
| 1 | QA-P8-02 | The speed tests name a target but cannot fail on it | `e2e/perf/pages.spec.ts:40`, `:53`, `:148`; `perf/venzini.js:87`, `:305`, `:319` | After `report(…)`, assert the p95 and the maximum against the NFR. In k6, add `checks: ['rate==1']` and a low error limit for `smoke`. Keep the times of stress and spike as reports. |
| 2 | CQ-P8-01 | The complexity exceptions hide growth, and the quality report repeats their old numbers | `docs/quality-report.md:65`, `apps/web/src/pages/planner/PlannerPage.tsx:107`, `apps/web/src/pages/approvals/ApprovalsPage.tsx:89` | Before the merge, write "`LineBandChart` and `Approvals` (29 each)" and the command used. In B7, correct the numbers in the comments and split `Planner` and `Approvals`. |
| 3 | QA-P8-01 | The web app has 28.1% of its lines covered; SDD 8.1 asks for 70% | `apps/web/vitest.config.ts:19` | Keep it in the backlog, and raise the gate with each new test. Start with the planner, the approvals and the network page. |

## Nice to have

| Rank | Original ID(s) | Title | File:line | Suggested fix |
| ---- | -------------- | ----- | --------- | ------------- |
| 1 | SEC-P8-05 | The API log files have no limit across restarts, and a flood can push out the older security log | `apps/api/src/core/logging/logging.module.ts:75-82` | Set `removeOtherLogFiles: true` and write the true rule in the comments and the known limits. Lower the nginx rate, or give the security events their own file. Test with old files already in the folder; this test should confirm the finding before the fix. |
| 2 | SEC-P8-06 | The full ZAP scan prints the health check at the end but does not use it | `.zap/full.sh:86`, `:93-105` | Also fail when `end.txt` has no line `Health at the end: 200`. |
| 3 | CQ-P8-02 | A refused quantity comes back as an alert after the dialog is cancelled | `apps/web/src/pages/planner/PlannerPage.tsx:445` (with 168-171 and 236) | In `onClose`, also call `setNotice(null)`; add a test. |
| 4 | QA-P8-03 | One message still passes 25 words, and two files say that it is checked | `packages/contracts/src/sentence-length.test.ts:32`, `docs/usability/tc-use-02-sentences.md:8`, `apps/api/src/explanation/plan-reasons.ts:81` | Correct the comment, the sheet and the row of the quality report. When the text is shortened, add `fixedRefusalText` with the longest reason to the length check. |
| 5 | QA-P8-04 | Two checks of the forecast page can pass without checking anything | `e2e/real/network.spec.ts:76-77`, `:85` | Remove the `catch` and the `if`, choosing a station that sells Diesel. Use `toHaveCount(3)` as in `forecast.spec.ts`. |
| 6 | QA-P8-06 | The scripts that calculate the reported numbers have no test | `perf/report.mjs:124`, `:47`; `.zap/full-report.mjs:24`; `.zap/full.sh:82-105` | Put `recovery`, `numbers` and the ZAP decision in functions, with a small test on a few invented rows. |
| 7 | QA-P8-05 | The defect count leaves out defects that fit its own definition | `docs/quality-report.md:85`, `:97`, `:114` | Add the false sentence, decide on the second item, and correct the web row and the total. Or say why they are not counted. |
| 8 | CQ-P8-03 | The security checklist still gives finished work to Phase 8 | `docs/security-checklist.md:8`, `:103`, `:107` | "22 done, 1 Phase 8, 4 N/A"; mark both tests done with their files. |
| 9 | CQ-P8-07 | The workflow headers do not match what the jobs do | `.github/workflows/zap.yml:9`, `.github/workflows/perf.yml:4-5`, `:18` | Say which scan fails on which level; add `perf/limits` to the header and the options, or remove the case. |
| 10 | CQ-P8-04 | The working rules name an old Node version and an old state | `CLAUDE.md:67`, `AGENTS.md:67`, `CLAUDE.md:13`, `package.json:5` | "Node LTS ≥ 26"; update the heading and the description. |
| 11 | CQ-P8-05 | The document index and the README tree are incomplete | `docs/README.md:3`, `:22`, `README.md:328-335` | Add the missing lines; "while building the project". |
| 12 | CQ-P8-06 | Header comments that are garbled, badly wrapped or out of date | `perf/venzini.js:4`, `apps/api/test/browser/server.ts:2-3`, `apps/api/src/explanation/risk-reasons.ts:1`, `apps/web/src/features/dev/DevTools.tsx:1`, `apps/web/src/mocks/dev.ts:2`, `e2e/tests/devtools.spec.ts:1` | State the one real pace, wrap the lines again, and write "demo build only". |
| 13 | CQ-P8-09 | `reloadIfOutdated` also rewrites the error message | `apps/web/src/api/hooks.ts:71` | Return whether the new version arrived and let the caller choose the message, or say it in the comment. |
| 14 | CQ-P8-08 | The test "is this the demo?" is written nine times under several names | `apps/web/src/api/session-mark.ts:7` and the eight other places listed in `code-quality.md` | One named constant (`IS_DEMO`) in `lib/`. First check that the mock is still left out of the real build. |
| 15 | CQ-P8-10 | Small copies between the browser test suites | `e2e/real/admin.spec.ts:84-95`, `e2e/real/growth.spec.ts:72-83`, and the other pairs listed in `code-quality.md` | In B7, move the shared steps to a helper file used by the suites. Keep `words.ts` separate from the page code. |

No finding was moved from its mapped level.

## Gate numbers (as reported)

From nitpick (`stqa.md`), with the duplication measured by tidy:

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| API statements | ≥ 80% | 98.52% (4,817 / 4,889), CI run 52535148029 | pass |
| API branches | ≥ 70% | 95.79% (2,368 / 2,472), same run | pass |
| Engine lines (`src/**/engine/**`) | ≥ 80% | 98.61% to 100% by folder | pass |
| Web app lines (SDD 8.1) | ≥ 70% | 28.11% (515 / 1,832) | **fail**; the gate held in CI is 28% (QA-P8-01) |
| Complexity | ≤ 10 per function | lint not run by nitpick; tidy ran ESLint: 0 errors, no new exception. 34 exceptions, all marked "MVP baseline P2-T8" | pass for the API; the exceptions are older, but some have grown (CQ-P8-01) |
| Duplication | < 3% | 0.94% | pass |
| Vulnerabilities | 0 High or Critical | 0, from `docs/security-report.md` | pass; the full ZAP scan is not complete (item 26 open) |
| Forecast MAPE, bias, band | ≤ 15%, ≤ 5%, ≥ 75% | 8.9%, +2.9%, 84.1% | pass |

CI run 52535148029 measured commit `455a1b5`, not `474f7ac`: the three API spec files changed in `e1ebbbb` are not in it. The
other web app values are 28.57% of statements and 21.40% of branches; nitpick did not recalculate them. Defects found by
nitpick: 6 (0 High, 2 Medium, 4 Low).

From tidy (`code-quality.md`):

| Metric | Value |
| ------ | ----- |
| Highest complexity | 43: the mock's API-13 edit handler, `apps/web/src/mocks/handlers/plans.ts:431` (one of the 34 known MVP exceptions). Without an exception: 10, the limit |
| Duplication % | 0.94% (819 of 86,871 lines, 89 clones; `pnpm dup` on the whole repository) |
| Findings | 10 (0 High, 1 Medium, 9 Low) |

From firewall (`security.md`): second pass, High 0 / Medium 0 / Low 2, secrets found 0; first pass, High 0 / Medium 0 /
Low 4 (all fixed, with the rest in SEC-P8-05 and SEC-P8-06), secrets found 0.

## Duplicates merged

None: no two findings describe the same problem in the same file.

Related but kept separate:

- SEC-P8-06 and QA-P8-06 both touch `.zap/full.sh`: a check that is missing, and a decision without a test. They are best
  done together.
- CQ-P8-07 also concerns the ZAP scan, but only the header of its workflow.
- CQ-P8-01, QA-P8-03 and QA-P8-05 each correct a different statement of `docs/quality-report.md`.
- CQ-P8-01 and CQ-P8-02 both touch `PlannerPage.tsx`: complexity, and an alert that stays.

## Not checked

- captain-drop has no shell: nothing was run and no cited source file was opened. The main session was already fixing
  findings during this review; the verdict is for commit `474f7ac`, not for the working tree.
- **Item 26 of the security checklist is open:** 20 of the 21 parts of the full ZAP scan are complete. The part "manager
  pages" runs again in run 52583694320, and its result is not part of this review.
- Not run by any reviewer, as reported: the test suites, the build and Docker. The files of the GitHub runs were not opened.
- Found by reading, not tried: SEC-P8-05 (from the code of pino-roll) and CQ-P8-02.
- For CQ-P8-01, the complexity at the base commit was not measured, so part of the growth may be older than Phase 8.
- Still waiting for people, as the documents say (from nitpick): TC-USE-01, the reading of TC-USE-02 and the signature of
  AC-21. TC-AI-05 is planned for Phase 9.
