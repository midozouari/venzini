# STQA review – Phase 7 (Edits, limits, decisions and history)

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| nitpick | 7 | 27 Dec 2026 | 23f9e42 |

| Metric | Value |
| ------ | ----- |
| Statements % | 98.29% (4,783 / 4,866) |
| Branches % | 95.28% (2,343 / 2,459) |
| Defects found | 5 (0 High, 2 Medium, 3 Low) |

`pnpm test:cov`, `apps/api` part (unit and API tests together): 148 files, 2,772 tests, all passed (436 s). `pnpm test`: all passed (API unit 1,316, web 286, contracts 98, sample-data 73, config 2, guard 82). `pnpm typecheck`: clean.

Four of the five findings are missing or weak tests. Only QA-P7-03 is wrong behaviour, and it is small.

## Gates

| Gate | Threshold | Measured | Result |
| ---- | --------- | -------- | ------ |
| Statements | ≥ 80% | 98.29% | pass |
| Branches | ≥ 70% | 95.28% | pass |
| Engine lines (`src/**/engine/**`) | ≥ 80% | threshold met; `routing/engine` 99.86%, `routing/engine/validator` 100%, lowest engine folder (`forecast/engine/stat`) 98.61% | pass |
| Routing module lines (`src/routing/**`, P6-T7) | ≥ 80% | threshold met; `src/routing` 98.6% | pass |
| Complexity | ≤ 10 per function | `pnpm lint` clean; `apps/api` has no exception outside generated code, the web app and the packages only those marked "MVP baseline P2-T8" | pass |
| Forecast MAPE, bias, band (TC-AI-01) | ≤ 15%, ≤ 5%, ≥ 75% | the gated tests are part of the run and passed | pass |
| Duplication | < 3% | measured by tidy, see `code-quality.md` | – |

New modules: `src/decision` 99.62% statements and 94.94% branches; `src/edit` 99.46% and 97.14%.

Load, stress and soak tests and the full ZAP scan are planned for Phase 8.

## Techniques used

| Technique | Used? | Example test |
| --------- | ----- | ------------ |
| Equivalence partitioning | yes | `history.e2e-spec.ts:130` (searches and IDs that find nothing: wildcards, SQL text, unknown IDs) |
| Boundary value analysis | yes | `edit-analyzer.spec.ts:50` (0, 1, 60, 61, 180, 181 min) and `:145` (9.94%, 9.95%, 25.04%, 25.1%); `recalculate.spec.ts:144` (back at 22:00, 22:01); `plan-quantities.e2e-spec.ts:158` (maximum, maximum + 1 L) |
| Decision tables | yes | `decisions.e2e-spec.ts:45` (rules R1 to R9 of API-15 and API-16) |
| State transitions | yes | `decision-states.e2e-spec.ts:29` (plan, SM-01) and `:96` (delivery, SM-02) |
| Use cases | yes | `uc-06-edit`, `uc-07-decide` and `uc-08-history` flow tests |
| Statement and branch coverage | yes | the gates above |
| Gray box, database-aware | yes | `decision-log.e2e-spec.ts:253` (a trigger makes the log write fail; every row compared) |
| Races | yes | `decisions-races.e2e-spec.ts:73`, `plan-edits-races.e2e-spec.ts:52` |
| TC-AI-04 | yes | `edited-plans.spec.ts:314` |

Everything the plan places in P7 is present: decision table, state transitions, races and TC-AI-04.

## Findings

### QA-P7-01 – Edits and decisions are never tested on a plan without a known cost

- **Severity:** Medium
- **Where:** `apps/api/src/decision/decision.service.ts:267`, `apps/api/src/routing/stored-result.ts:89`, `:114`, `:122`
- **Evidence:** when a tanker has no consumption, the plan is valid and its cost is empty (ERR-DATA-03).
  - The coverage report shows uncovered branches at `decision.service.ts:267` and `stored-result.ts:89-123`. Line 267 is `const noDifference = plan.totals.cost_usd === null ? null : 0;`.
  - The parts are tested alone: `edit-analyzer.spec.ts:178`, `plan-view.spec.ts:283`, `history.spec.ts:43`.
  - No test edits, approves or rejects such a plan, and a search of `test/api` finds no plan without a cost.
- **Why it matters:** an edit reads the stored plan back and the validator checks its costs. A mistake on this path would refuse every edit of such a plan (500), or write a wrong cost in a log entry that can never be corrected (TBL-24). The approved deviation P7-T1 says these fields can be null.
- **Suggested fix:** one API test with a planned tanker without consumption: move a stop, check the empty cost fields and no RISK-07, move it back, approve it, then read the entry through API-18.

### QA-P7-02 – No test checks the delivery window written in the decision log

- **Severity:** Medium
- **Where:** `apps/api/src/decision/decision.service.ts:322`, `apps/api/test/api/decision-log.e2e-spec.ts:72`
- **Evidence:** the log must keep the window of the plan's own inputs, not today's (deviation P7-T6, "the delivery window of the plan's own inputs"). The code does this in the loop `for (const s of inputs?.stations ?? [])`.
  - `decision-log.e2e-spec.ts:39`, "every column", checks neither `window_open` nor `window_close`. No other API test does for a logged entry.
  - `snapshots.spec.ts:25` uses a fixed window, so it does not reach this code.
  - If the loop were removed, or open and close were swapped, no test would fail (deduced from reading, not tried).
- **Why it matters:** the entry is a frozen record (FR-72). A wrong window would be permanent and would make a good decision look wrong later.
- **Suggested fix:** generate a plan, change the station's window through API-05, approve the delivery, and expect the old window in the entry. Add the second case, a plan without inputs, which must take today's window.

### QA-P7-03 – A note with only spaces is stored as spaces

- **Severity:** Low
- **Where:** `apps/api/src/decision/decision.service.ts:291`, `packages/contracts/src/plans.ts:324`
- **Evidence:** the approved rule says "An empty note, or one with only spaces, is stored as **no note**" (`docs/sdd-deviations.md:119`). The code is `note: note || null`, and the contract is `noNul(z.string().max(500)).optional()`, without a trim. A note of three spaces is therefore stored as three spaces (read in the code, not tried). The mock has the same line (`apps/web/src/mocks/handlers/plans.ts:278`).
  - The test "empty or left out: null" (`decision-log.e2e-spec.ts:247`) sends only `''`. It tests neither a missing note nor spaces.
- **Why it matters:** the behaviour breaks an approved rule, in a log that cannot be corrected. The effect is small: the reject dialog trims the note (`ApprovalsPage.tsx:535`), so only a direct API call reaches it.
- **Suggested fix:** store null when the trimmed note is empty, in the API and the mock. Test `''`, `'   '` and no note. Decide whether other notes keep their outer spaces.

### QA-P7-04 – A rejection is refused for one reason only in the tests

- **Severity:** Low
- **Where:** `apps/api/src/routing/plan-maker.ts:203`, `apps/api/test/api/plan-rejections.e2e-spec.ts:268`, `apps/api/test/api/decisions.e2e-spec.ts:77`
- **Evidence:** rule R7 (422 ERR-PLAN-03) is tested twice, both times with no driver. Two other causes have no test:
  - **Fixed litres of another station** that no longer fit the newest data: `throw this.noPlan(fixedRefusalText(named), purpose)`. It is tested for a quantity edit only (`plan-quantities.e2e-spec.ts:339`, `:365`).
  - **A day outside the 7 forecast days:** `checkRange` (`plan-maker.ts:110`) answers 400 ERR-VAL-02 on the field `delivery_day`, which the API-15 request does not have. The case is a known limit (`docs/phase-7-plan.md:294`), but it is tested for API-11 only.
- **Why it matters:** in both cases the manager cannot reject a delivery for a reason that has nothing to do with it. The text is all they have to understand why (FR-82).
- **Suggested fix:** add both rows to the refused rejections, with the exact text and "no table changed". For the second, check that the text helps the manager, who sent no day.

### QA-P7-05 – Three tests check less than their name says

- **Severity:** Low
- **Where:** `apps/api/test/api/decisions-races.e2e-spec.ts:153`, `apps/api/test/api/decisions.e2e-spec.ts:166`, `apps/api/test/api/plan-edits-races.e2e-spec.ts:153`
- **Evidence:**
  - **"the rejection is refused, nothing is lost"** checks the status 409 and that the stop is not rejected. It does not check the error code, that the approval or move saved meanwhile is still there, or the number of log entries. `plan-queue.e2e-spec.ts:73` does this properly, with every row compared.
  - **"the others keep their moment"** checks only counts. The test clock is fixed, so all decisions have the same moment and a changed one could not be seen.
  - **"there is always exactly one current plan"** ignores the three answers, so three errors 500 would pass. More than one current plan is already impossible, because of the unique index `plan_one_current_per_day` (`20261203090000_planning_tables/migration.sql:335`).
- **Why it matters:** these names are used as proof of NFR-26 and FR-71. The behaviour itself looks right in the code.
- **Suggested fix:** compare every row before and after the late rejection, and check its code; give the first approval another moment and compare it; check the statuses of the three answers.

## Checked and found fine

- **Decision table:** each rule R1 to R9 has a test, and the refusals R1 to R4, R7 and R8 compare the rows of 11 tables. The overload is exactly 1 L, on one trip of a tanker with two; both trips are blocked and the other tankers are not.
- **States:** every arrow of SM-01 and SM-02 in the phase plan is tested, with the refused ones. "Only the tanker", "only the arrival, by 1 minute" and "only 1 L" are in `plan-write.spec.ts:174`.
- **Forced races:** `sendInOrder` waits until PostgreSQL shows each request waiting for the day lock, so the order is real. The 50 rounds of SDD 8.3 are there. The two cases of QA-P6-05 are now tested (`plans-races.e2e-spec.ts:119`).
- **All or nothing (TC-REL-02):** the log write fails at the first, a middle and the last of 6 entries, and the lock of the resources fails too. Each time every row is unchanged, the answer is ERR-SYS-04, and no name or note is in the log.
- **Append-only log (NFR-14, TC-SEC-07):** UPDATE, DELETE and TRUNCATE are refused for the application and for the owner. No write route exists for any role.
- **No decision without its entry (FR-71):** four test files check it at their end over their whole database (`plan-suite.ts:65`).
- **TC-AI-04:** the expected risks are worked out a second time in the test, without the analyzer. Precision and recall are 100% for each of the seven types. The base set of SC-05 gives no RISK-02 or RISK-03; the document says so, and other plans cover them.
- **Validator on edited plans:** a risk removed, a false risk added and a figure changed by 1 are all caught.
- **Limits (ALG-07):** the two SDD examples, each binding limit, every tie, an overloaded tanker and an unknown tank level.
- **Fixed litres:** every delivery of SC-01 to SC-04 at its maximum, none refused.
- **Queue (SEC-P6-03):** same user twice, and the sixth waiting job, both 429.
- **History:** each filter, each pair of filters, Tunis day limits to the millisecond, and 250 entries of two moments without overlap between pages.
- **Roles and mock parity:** the new routes are in the shared role and attack tables. 106 parity tests cover Phase 7, 409 included. The cases left out are listed in `parity/phase-7.ts:8`.

## Not checked

- **SDD and SRS PDFs:** they could not be opened here (no PDF tool). Requirement IDs and rules come from the code, the tests and `docs/`, so the SDD chapter 8 was not compared directly.
- **Speed figures of `docs/ai-evaluation.md`** (NFR-01, NFR-19, NFR-20): the `perf:*` commands are outside the reviewer's list. They are reported, not a gate, and CI does not run them.
- **Playwright tests:** not run.
- **No code was broken on purpose.** "Would this test fail?" was answered by reading.
