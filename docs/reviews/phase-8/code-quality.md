# Code Quality – Phase 8

| Agent | Phase | Date | Commit reviewed |
| --- | --- | --- | --- |
| tidy | 8 | 29 Dec 2026 | 474f7ac |

| Metric | Value |
| --- | --- |
| Highest complexity | 43: the mock's API-13 edit handler, `apps/web/src/mocks/handlers/plans.ts:431` (one of the 34 known MVP exceptions). Without an exception: 10, the limit |
| Duplication % | 0.94% (819 of 86,871 lines, 89 clones; `pnpm dup` on the whole repository) |
| Findings | 10 (0 High, 1 Medium, 9 Low) |

## Findings

### CQ-P8-01 – The complexity exceptions hide growth, and the quality report repeats their old numbers
- **Severity:** Medium
- **Where:** `docs/quality-report.md:65`, `apps/web/src/pages/planner/PlannerPage.tsx:107`, `apps/web/src/pages/approvals/ApprovalsPage.tsx:89`
- **Evidence:** The report says "in the product, `LineBandChart` and the station form (28 each)". ESLint without the inline exceptions gives `LineBandChart` 29, `Approvals` 29, `StationDialog` 28, `Planner` 26. The comments still say "MVP baseline P2-T8 (18)" for `Planner` and "(24)" for `Approvals`. Others are also behind: `ForecastPage` 22 → 25, `Shell` 14 → 16, `NetworkPage` 16 → 18. Phase 8 changed all these files; the values at the base commit were not measured, so part of the growth may be older.
- **Why it matters:** The report promises measured numbers, and this one is not. An exception without a limit lets a function grow with no warning.
- **Suggested fix:** Before the merge, write "`LineBandChart` and `Approvals` (29 each)" and the command used (`npx eslint … --no-inline-config`). In B7, correct the numbers and split `Planner` (notice, map legend, dialogs) and `Approvals`. CQ-P7-02 covers only the API-13 handler and `ImpactBar`.

### CQ-P8-02 – A refused quantity comes back as an alert after the dialog is cancelled
- **Severity:** Low
- **Where:** `apps/web/src/pages/planner/PlannerPage.tsx:445` (with 168-171 and 236)
- **Evidence:** `onError` fills both `quantityError` and `notice`. The page shows `notice && !quantityStop`, and `onClose={() => setQuantity(null)}` does not clear `notice`. So "Cancel" after a refusal shows the same refusal on the page. The comment at line 170 says this happens only when "the new plan has no such stop any more". Found by reading; not run.
- **Why it matters:** The manager gave up the change and still sees its error. The comment describes a behaviour the code does not have.
- **Suggested fix:** In `onClose`, also call `setNotice(null)`; add a test.

### CQ-P8-03 – The security checklist still gives finished work to Phase 8
- **Severity:** Low
- **Where:** `docs/security-checklist.md:8`, `:103`, `:107`
- **Evidence:** Line 8: "Since P8-T3: 21 done, 2 Phase 8, 4 N/A", but item 27 is now `done` and only item 26 is open. Line 103: TC-SEC-01 "done (API); UI part in Phase 8", but `e2e/real/access.spec.ts` exists. Line 107: TC-SEC-05 HTTPS "Phase 8", but item 4 (HTTPS) is `done`.
- **Why it matters:** The file contradicts itself and the security report.
- **Suggested fix:** "22 done, 1 Phase 8, 4 N/A"; mark both tests done with their files.

### CQ-P8-04 – The working rules name an old Node version and an old state
- **Severity:** Low
- **Where:** `CLAUDE.md:67`, `AGENTS.md:67`, `CLAUDE.md:13`, `package.json:5`
- **Evidence:** "Node LTS ≥ 24", while `package.json:8` asks for `>=26` and `.nvmrc` says 26. The heading says "v1 backend in progress", and the package description ends with "(MVP)".
- **Why it matters:** Someone who installs Node 24 from this rule does not meet the version the project asks for.
- **Suggested fix:** "Node LTS ≥ 26"; update the heading and the description.

### CQ-P8-05 – The document index and the README tree are incomplete
- **Severity:** Low
- **Where:** `docs/README.md:3`, `docs/README.md:22`, `README.md:328-335`
- **Evidence:** "Every document of the Venzini project", but `stqa-plan.md`, `security-checklist.md`, `ai-evaluation.md`, `sample-data-rules.md`, the phase plans and `reviews/` are not listed. The prompt log is described as "while building the MVP". The README tree has no `perf/`, `.zap/` or `docker-compose.perf.yml`, all added in this phase, and the README does not name `pnpm check:same`, `pnpm dup` or `pnpm knip`.
- **Why it matters:** A new reader cannot find the speed and security tests from the README.
- **Suggested fix:** Add the missing lines; "while building the project".

### CQ-P8-06 – Header comments that are garbled, badly wrapped or out of date
- **Severity:** Low
- **Where:** `perf/venzini.js:4`, `apps/api/test/browser/server.ts:2-3`, `apps/api/src/explanation/risk-reasons.ts:1`, `apps/web/src/features/dev/DevTools.tsx:1`, `apps/web/src/mocks/dev.ts:2`, `e2e/tests/devtools.spec.ts:1`
- **Evidence:** `perf/venzini.js:4`: "with one request a second at most every 0.7 s" gives two different rates. `server.ts` breaks a sentence after "the", and `risk-reasons.ts:1` is one line of about 150 characters. The last three files say "MVP builds only", while the toolbar now belongs to the demo build.
- **Why it matters:** The first comment explains the load used for the speed results, and it cannot be understood.
- **Suggested fix:** State the one real pace, wrap the lines again, and write "demo build only".

### CQ-P8-07 – The workflow headers do not match what the jobs do
- **Severity:** Low
- **Where:** `.github/workflows/zap.yml:9`, `.github/workflows/perf.yml:4-5` and `:18`
- **Evidence:** `zap.yml`: "The job fails on any High risk finding"; the full scan uses `.zap/full-report.mjs:24`, which fails on High and Medium (`riskcode >= 2`). `perf.yml:45` accepts `limits`, which is in neither the header nor the options.
- **Why it matters:** The header is what a person reads to know what a green job proves.
- **Suggested fix:** Say which scan fails on which level; add `perf/limits` to the header and the options, or remove the case.

### CQ-P8-08 – The test "is this the demo?" is written nine times under several names
- **Severity:** Low
- **Where:** `apps/web/src/api/session-mark.ts:7`, `app/IdleWatcher.tsx:26`, `stores/day.ts:7`, `lib/format.ts:103`, `features/history/EntryPanel.tsx:93`, `pages/login/LoginPage.tsx:117`, `app/App.tsx:81`, `app/Shell.tsx:18`, `main.tsx:12`
- **Evidence:** `import.meta.env.VITE_USE_MOCKS` is compared with `'true'` in each file, as `shared`, `serverCounts`, `kept`, or with no name.
- **Why it matters:** The differences between the two builds are hard to list, and a mistyped string would not be noticed.
- **Suggested fix:** One named constant (`IS_DEMO`) in `lib/`. `main.tsx`, `App.tsx` and `Shell.tsx` may need the literal so that the mock is left out of the real build; check this before changing them.

### CQ-P8-09 – `reloadIfOutdated` also rewrites the error message
- **Severity:** Low
- **Where:** `apps/web/src/api/hooks.ts:71`
- **Evidence:** `if (e.code === 'ERR-API-03' && arrived()) e.message = PLAN_RELOADED_MESSAGE;`. The name and the comment speak only of loading again; the function changes the error it received (complexity 9).
- **Why it matters:** Someone looking for the source of this message does not expect it here.
- **Suggested fix:** Return whether the new version arrived and let the caller choose the message, or say it in the comment.

### CQ-P8-10 – Small copies between the browser test suites
- **Severity:** Low
- **Where:** `e2e/real/admin.spec.ts:84-95` and `e2e/real/growth.spec.ts:72-83`; `e2e/real/fixtures.ts:94-100` and `e2e/tests/helpers.ts:24-30`; `e2e/real/resources.spec.ts:76-83` and `e2e/stack/pages.spec.ts:37-42`
- **Evidence:** jscpd reports these pairs, 6 to 12 lines each. The sentence "Venzini could not be reached. Please try again." is also typed in five files of `e2e/real` and one of `e2e/stack`.
- **Why it matters:** Little today; a change of a form must be made twice.
- **Suggested fix:** In B7, move the shared steps to a helper file used by the suites. Keeping `words.ts` separate from the page code is deliberate and right.

## Checked and found fine

- **Scope of the reading:** the phase's source, configuration and documents were read; most spec files of `e2e/real`, `docs/performance-report.md` and `docs/usability/` were checked only by tools or searches. No test, build or Docker command was run.
- **Lint:** `npx eslint` on the web app, the API, the packages, `e2e`, `perf` and `.zap`: 0 errors. No new complexity exception. The report's count of 34 is right.
- **API client:** `request` is split into small functions, and its old exception is gone.
- **Repeated error panels:** replaced by one `LoadFailed`.
- **Mock and API:** the mock uses the API's own templates and validation answers; the parity tables cover the 23 endpoints.
- **Browser test support:** `apis.ts`, `web.ts` and `run.ts` are short, with comments that explain the reasons.
- **Dead code:** no unused new file or function found. A few new exports are used only in their own file, which is harmless. The seed code of the demo plan was removed completely.
- **Banned APIs and tokens:** no raw hex value and no `dangerouslySetInnerHTML` in the phase's web changes.
- **Quality report:** the sums (42 defects, 31,837 lines, 188 browser tests, 27 security items) are right.
- **Installation guide and known limits:** no false statement found; the commands exist.
- **Names:** they follow the ID families used in the repository (API, TPL, ERR). The SDD text was not opened again for each name.
- **Already in the backlog, not repeated:** CQ-P4 to CQ-P7 items for B7 and the `.sort()` calls (S2871).
