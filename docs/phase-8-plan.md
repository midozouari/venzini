# Phase 8 plan: connect, test, deliver

Written on Sunday 27 December 2026, on `phase-8-connect` (from `main`, 5865dec). **Approved on Monday 28 December 2026**, with the answers of section 9.2 and two changes: B2 and B3 run one after the other, and the calendar moves by one day (section 8.1).
Where this plan says "B3", it means Build 3 of section 8.

## The short version

- **7 builds.** B1 to B6 make P8-T1 to P8-T8 and the first part of P8-T10, in one pull request. B7 makes the first part of P8-T9 on its own branch.
- **It fits, but tightly.** The builds of Phase 7 took 1 h to 1 h 30 each, from commit to commit. Seven builds are about 10 to 13 hours of work, from Monday evening to Thursday, with Phase 9 in between and no free evening. All the k6 tests run on GitHub Actions, not on the laptop.
- **Two tasks are cut in two, not dropped.** The clean-up of the forecast code (P8-T9) and the final numbers and tag (P8-T10) must wait for Phase 9.
- **Three things nobody had written down** are in this plan: the real API runs on today's date while the data lives in November (Q1), the rate limits would count everybody as one computer behind nginx (section 1.4), and three SRS tests need people or a decision (section 6.3).

### What of T9 and T10 waits for Phase 9

| Task | Now, in Phase 8 | After Phase 9 |
| --- | --- | --- |
| P8-T9 | Every module except the forecast | `apps/api/src/forecast`, the backtest and the new model code. Phase 9 needs the backtest switches to compare the new model with fc-stat-1.0.0; cleaning them first would mean writing them again |
| P8-T10 | README, installation guide, deviations, known limits, security report, quality report | The model's name and accuracy in every document, last test counts, a short repeat of the speed and security checks, **the long runs on the final code, moved here from P8-T4 (Entry 137): the full real suite 3 times in a row in the three browsers, the demo suite in the three browsers, the container tests and `check:same`, laptop plugged in and nothing else running**, the demo video, **the tag v1.0.0 (once, at the very end)** |

The part after Phase 9 is one last build, about 1 h 30, on Thursday 31 December, with B7 and the release. Phase 9 starts on Wednesday 30 December, after B6.

## 1. The state today

### 1.1 Everything is on the mock

`VITE_USE_MOCKS=true` is set in `apps/web/.env.development` and in `.env.production`. All 8 screens and all 23 endpoints (API-01 to API-19, API-P1 to API-P4) are answered by the browser mock. The real API also has all 23, but no screen has ever used it. There is no web container, no proxy from the dev server to the API, and CI never builds an image.

**What already protects us:** the shared request tables of Phases 4, 6 and 7 run on both sides and compare status, error code and field. They cover 13 endpoints. **Not covered: API-01 to API-05, API-09, API-10, API-19, API-P1, API-P4.** The tables do not compare the content of a good answer. That is the work of P8-T1.

### 1.2 Differences, screen by screen

"Mock" in the last column means that the mock is corrected; "screen" that the page changes; "test" that only the test must know.

| Screen (endpoints) | Difference between the mock and the real API | Fix |
| --- | --- | --- |
| **All** | A reload logs out and resets everything on the mock; the real API keeps the session and the data | Test: a fresh database for each test (section 6.2) |
| **All** | The mock never answers 429 (too many requests) | Screen: show the ERR-API-02 sentence; one test on the real API |
| **All** | The mock's clock starts on 02 Nov 2026, 08:00; the API uses the real date | Q1 |
| **UI-01 Login** (API-01 to 03) | `rania.m` is always locked on the mock. In the database the lock ended on 02 Nov, so on the real date the account is open | Test: lock an account with 5 wrong passwords |
| **UI-01 Login** | The page says "MVP prototype · fake sample data only" | Screen: the word "MVP prototype" only in the demo build |
| **UI-02 Network** (API-09, P1) | Hours: 27 of 38 tanks differ, by up to 14.4 h; no risk level changes. ST015 Diesel: 150 h on the mock, "lasts the 7 days" on the API | Test: read the value from the answer, not a fixed number |
| **UI-02** | `formatHours` rounds to the nearest hour: a high-risk tank at 23.9 h shows "24 h" | Screen: round down |
| **UI-02** | Station with one unknown tank: the mock says "data unavailable" for the station; the API keeps the known tank's risk and names the fuel. The page never shows that reason | Mock and screen |
| **UI-02** | Plan status of 03 Nov: none on the mock, `draft` on the API (sample plan PL-2211) | Data: PL-2211 leaves the seed, as decided in Phase 7 (Q5) |
| **UI-02** | Station order (region or ID), form of `as_of`, count of tankers, sentences for 1 hour, less than 1 hour and empty tank | Mock follows the API |
| **UI-03 Forecast** (API-10, 19) | The mock shows fc-sim-1.1.0 values, the API fc-stat-1.0.0: other litres, confidence and reasons | Test: compare the page with the answer |
| **UI-04 Resources** (API-06, 07) | None known in status and code (Phase 4 table) | T1 checks the content |
| **UI-04 Trips** (API-08, P3) | The mock has no trips of past plans (R-13 to R-39): empty list and 404, where the API lists them and answers 409 | Mock gets them, then the missing case is added to the table |
| **UI-05 Planner** (API-11 to 14, P2) | The mock plays 5 scripted scenes on fixed stations; the API calculates a different plan, with other tankers and stops | Test: find the stations in the plan. The scripted scenes stay on the mock |
| **UI-05** | After the first edit the API gives new stop and route IDs, the mock keeps them | Already safe: the page selects by station. One test proves it |
| **UI-05** | 6 fields of the API are never shown: waiting time, tankers without a driver, missing cost, data unavailable, other warehouse, partly served | Screen |
| **UI-05** | A station that gets one of its two fuels reads "is not served today", which is false | Screen, with a second sentence in the template catalogue |
| **UI-05** | A plan of a later day shows hours counted from the first forecast day, without saying it | Screen: one short line |
| **UI-06 Approvals** (API-15, 16) | `no_longer_served` is not shown: an approved station can disappear in silence after a rejection | Screen, with the risk level |
| **UI-06** | A rejected station reads "… It moves up in tomorrow's plan", which is false | Screen: TPL-UNS-02 alone |
| **UI-06** | The reject dialog does not say that the manager's route edits are replaced | Screen: one sentence |
| **UI-07 History** (API-17, 18) | The API entry holds more (window, driver, trip, warehouse, fuel names, every trip of a plan). "It may belong to an earlier session of the demo" is false with a database | Screen: show driver, trip and window; the trips of a plan behind "details" |
| **UI-08 Users** (API-04) | The mock lets the last admin be removed, and a password reset does not end sessions | Mock |
| **UI-08 Stations** (API-05) | The mock replaces the whole tank list, gives no warehouse to a new station and never changes distances | Mock |

### 1.3 One difference that stays

SDD 7.4 asks that the MVP test suite passes **unchanged** on the real API. It can't: its scenes expect the scripted answers (for example "drag ST012 onto T-02: 34,000 L on 32,000 L"). SDD 8.1 only asks that every flow passes. So the same flows are written once for the real API, and the old suite keeps guarding the demo (Q3). This goes into `sdd-deviations.md`.

### 1.4 What only appears when nginx stands in front

- **Rate limits count addresses.** Behind nginx, the API would see one address for everybody: ten logins a minute for the whole company, and an attacker could block all of them. The API must trust exactly one proxy, and nginx must overwrite the address header, so that nobody can invent an address.
- **Waiting time.** At most 6 plans can queue, each up to 8 s plus reading and saving: about 50 s. nginx waits 75 s for `/api`.
- **The strict page policy (CSP) has never been applied to the pages**, only to the API. The dialog and map libraries may add styles that it blocks. B3 finds out; if needed, only inline *styles* are allowed, never inline scripts.

## 2. How the switch works

**One setting: `VITE_USE_MOCKS`, read when the web app is built.**

| Command | Setting | Who answers |
| --- | --- | --- |
| `pnpm dev`, `pnpm build` and the web container | `false` | The real API. The dev server (5173) passes `/api` to port 3000 |
| `pnpm dev:demo`, `pnpm build:demo` | `true` | The browser mock, no server needed |
| `pnpm test` (web unit tests) | not used | The mock handlers, inside the tests |

- **No handler at runtime:** with `false`, the mock code, its sample data and `mockServiceWorker.js` are not in the build. A test searches the built files for them, and an e2e test checks that no service worker is registered. A worker left in the browser by an older demo is removed at start.
- **"Slice by slice" is the order of the work, not a mixed mode.** The SDD imagines one slice real and the others on the mock. That can't work here: the login is a session on one side only, so a page would be logged in on one and refused by the other. Instead, B2 goes slice by slice: login and administration; resources and trips; network and forecast; planner; approvals and history. Each is finished when its tests pass on the real API. To record as a deviation.
- **Developer toolbar:** only in the demo build, as today. Scenarios on the real API come from the seed (`pnpm db:reset --scenario SC-03`).
- **Demo clock:** it stays inside the mock. For the real API see Q1. The first delivery day shown stays 03 Nov 2026, by `VITE_DEFAULT_DELIVERY_DAY`, because the sample data ends on 02 Nov.
- **Public demo:** I found none: no hosting set-up in the repository, no address on the GitHub page, no GitHub Pages. The demo build can be put on any static host later without a server.
- **Demo video:** it uses the demo build, so `pnpm demo:video` keeps working.

## 3. The open backlog: my proposal for each item

Size: S under 30 minutes, M about an hour, L more. **You decide; nothing is closed here.** "Limit" means "known limit, written in the docs".

### 3.1 What a user would see, or a risk

| # | Item | Without it | Size | Proposal |
| --- | --- | --- | --- | --- |
| 1 | P6-T5 (Entry 119), new plan fields and the second sentence | The manager misses warnings; one false sentence | M | **B2** |
| 2 | P5-T6, two network screen changes | "24 h" on a high-risk tank; a missing reason | S | **B2** |
| 3 | P7 Build 4a, `no_longer_served` | An approved station disappears silently | S | **B2** (for a quantity edit, the unserved list is enough) |
| 4 | The reason of a rejected station | A false sentence | S | **B2** |
| 5 | P7 Build 4b, the history page | The log knows more than the page shows | M | **B2** |
| 6 | P6-T5 (Entry 122), hours of a later day | Hours that look wrong | S | **B2** |
| 7 | P6-T3, distances with 1 decimal | Nothing: already "123.4 km" on the planner | S | **B2**: check, then ask you to close it |
| 8 | P6-T3, 9th route color | With 9 or more tankers two routes share a color; the tanker's name is on every card and line | S | **Limit**: the sample has 6 tankers, and the design has 8 colors |
| 9 | SEC-P5-02, minimum group size | A dispatcher could deduce one station's forecast if a warehouse served only one | S | **Limit**: every warehouse serves at least 6 |
| 10 | SEC-P3-02, demo accounts created by default | A forgotten setting leaves a working admin account | S | **B3**: off unless asked; `.env.example` turns it on for the demo, as the SDD example does |
| 11 | SEC-P3-03, versions pinned by tag | A changed tool could read our CI secrets | S | **B3** |
| 12 | P3-T9, temporary tables | Nothing visible; one right too many | S | **B1** |
| 13 | SEC-P6-03, time limit on database queries | One slow query blocks others | S | **B5** |
| 14 | SEC-P6-04, memory limit of the routing worker | A huge plan could stop the API | S | **B5**, from a measurement on 100 stations |
| 15 | SEC-P6-05, NUL character in text fields | Error 500 instead of a clear message | S | **B1** |
| 16 | P6-T5 (Entry 120), waiting time of the proxy | "Could not be reached" while a plan is queued | S | **B3** |
| 17 | P6-T6, CI never builds the images | A broken image is found on the day of the demo | M | **B3** (it is P8-T8) |
| 18 | P5-T4, ZAP signed in as the manager | Forecast pages are never attacked past the login | S | **B5** |
| 19 | `semver`, 2 moderate alerts (lint tools only) | Nothing in the product | S | **B3**: an override. The other updates of this list are merged or replaced by newer ones |

### 3.2 The mock

| # | Item | Without it | Size | Proposal |
| --- | --- | --- | --- | --- |
| 20 | P3-T6, last admin and password reset | Demo and product behave differently | S | **B1** |
| 21 | P3-T7, stations | Same | M | **B1** |
| 22 | P5-T6, the API-09 differences | Same | M | **B1** |
| 23 | QA-P4-01, past trips | Same, and one missing case | M | **B1** |
| 24 | CQ-P7-09, edit sentences from the templates | A text could differ after a change | S | **B1** |
| 25 | CQ-P6-11 and CQ-P7-02, two long mock handlers, `ImpactBar` | Hard to read | M | **B7** |

### 3.3 Tests and tools

| # | Item | Without it | Size | Proposal |
| --- | --- | --- | --- | --- |
| 26 | Firefox slow or flaky | A red or a 17-minute check for no reason | M | **B4: cause found.** Firefox is not slow: in 60 CI runs its tests always took 165 to 218 s. The lost time (821, 775 and 649 s) was `apt` downloading system libraries that the machine already has; CI no longer does it |
| 27 | QA-P3-01, start-up path | A start-up fault is found late | S | **B3**: the Docker job starts the real thing; a unit test for `getConfig` |
| 28 | QA-P3-02, defensive branches | Three lines without a test | S | **B6** |
| 29 | QA-P4-03, one error message | One line without a test | S | **B1** |
| 30 | P4 review, text copy of the SDD for the agents | Nothing: `build/pdf-text/` has it since Phase 5 | S | Ask you to close it |
| 31 | P4-T1 and P5-T1, module rules and 2 circular imports | The structure can decay unseen | M | **B7**, with the check in CI |
| 32 | P5-T6, dependency table of SDD 5.4 | A wrong table | S | **B7**, as a deviation row |

### 3.4 Code quality, nothing visible

| # | Item | Size | Proposal |
| --- | --- | --- | --- |
| 33 | CQ-P5-03 with CQ-P6-04, one place for dates | S | **B7** |
| 34 | CQ-P4-02, comments; Sonar remark in `day-lock.ts` | S | **B7** |
| 35 | CQ-P4-03 `DayParam`; CQ-P4-04 `tripRecord`; CQ-P4-05 `util.ts` | S | **B7** |
| 36 | CQ-P6-17, compare function for old `.sort()` calls | S | **B7** |
| 37 | CQ-P7-04, log entries out of `decision.service.ts` | M | **B7** |
| 38 | CQ-P7-05, 06, 07, 08: four things written several times | M | **B7** |
| 39 | CQ-P6-03, 10 and CQ-P7-13: clearer routing engine | M | **B7**, only if the 154 plans stay identical |
| 40 | CQ-P6-12, clearer names (`Trip`, `View`…) | M | **Limit**: many files change, nobody gains before the deadline |
| 41 | CQ-P7-14, split long test files | M | **Limit**: moving tests now can only lose some |
| 42 | P5-T2/T3 forecast switches, and CQ-P5-05 `gapShare` | S | **After Phase 9**, with the second part of P8-T9 |

### 3.5 Open, but not for Phase 8 (they stay as they are)

- **Later:** the daily purge of unused forecasts (SEC-P5-01) and of old login attempts (SDD 5.5.5), not built: **limit**, and the soak test measures the growth; the cause of a partly served fuel; the history search above 20,000 entries; QA-P6-06, missing unloading times; the ranks of `routing-kit.ts`.
- **Watch:** `auth-session.e2e-spec.ts`, failed once; CQ-P5-08, `evaluate` at the complexity limit.
- **Phase 9:** QA-P5-02 with CQ-P5-09 (production inputs in TC-AI-01), the season factor at a change of month, orders larger than any tanker.

### 3.6 Open, but missing from the backlog

| Found in | Item | Proposal |
| --- | --- | --- |
| Phase 7 plan, Q5 | PL-2211 leaves the seed | **B1** (6 API test files and the sample-data tests use it) |
| Phase 7 plan, 2 | The reject dialog must say that route edits are replaced | **B2** |
| Report notes | No coverage gate on the web app; SDD 8.1 asks for 70% of lines | **B6**: measure first, then the gate at the real value if it is under 70% |
| Security checklist | TC-SEC-01, the part in the pages | **B4** |
| Phase 6 review | Two SonarCloud remarks to mark as accepted | **You**, two clicks |

## 4. P8-T5: performance

### 4.1 The machine

**All the k6 tests (load, stress, spike, soak) run on GitHub Actions, never on the laptop.** They are started by hand (`workflow_dispatch`), each scenario in its own job, so each one has its own fresh machine. **Load, stress and spike run twice**, to see how much two runs differ; the soak test runs once.

The SRS reference is 4 cores and 8 GB. `docker-compose.perf.yml` limits the three containers to **4 processors in all** (API 2, database 1.5, web 0.5) and keeps the 512 MB of the API and the database. k6 runs beside them, on the same GitHub machine, so the results are a little pessimistic. GitHub's machines are shared and not all equal: B5 writes down the processor and the memory of each job, and the report gives both runs, not the better one.

### 4.2 The scenarios

**No document says how many people use Venzini at once.** Decided (Q8): 20 as normal use, 100 as the extreme.

| Scenario | Users | Duration | What it shows |
| --- | --- | --- | --- |
| Smoke | 2 | 1 min | The script works; also in CI |
| **Load** | 20 | 12 min | Normal use against the targets |
| **Stress** | 20, 40, 60, 80, 100 | 5 × 3 min | Where it slows down. If 100 is fine, the report says "no limit found up to 100" |
| **Spike** | 10 → 100 in 10 s, 1 min, back to 10 | 6 min | Does it recover without a restart |
| **Soak** | 20 | **4 h** | Memory, connections, table growth, availability |

Each user makes at most 90 requests a minute: 70% reads (network, forecast, plan, history), 20% resources and trips, 10% plan edits and new plans. Edits are spread over the 7 delivery days, one manager per day, as real managers don't fight over one plan. **Approvals are not in the mix:** each one closes a day for ever, so they would end after 7. Their speed is measured by the existing `perf:decisions`.

### 4.3 The targets

| Source | Target | Today, without network and page |
| --- | --- | --- |
| NFR-01 (TC-PERF-01) | 100 edits in the browser, from drop to screen: 95% within 1 s, all within 2 s | API part: 131 ms (p95) |
| NFR-02, NFR-20 (TC-PERF-02) | 50 loads each of forecast, plan, network and history: 95% within 3 s | Reading a plan: 29 ms |
| NFR-19 (TC-PERF-03) | 20 new plans, each within 10 s | 458 ms (p95), 733 ms (max) |
| NFR-24 (TC-PERF-04) | 100 stations: plan within 30 s, edits within 2 s | 605 ms and 193 ms (p95) |
| SDD 5.10.1 | API-10 200 ms, API-P2 300 ms, API-09 400 ms, API-17 200 ms (p95) | |
| NFR-03 | Soak: 0 interruption, 0 restart | |
| **Proposed**, no source | Load: under 1% errors, no 5xx. Throughput is reported, it has no target | |

### 4.4 Our own rate limits

The product keeps its limits: 120 requests a minute per user, 10 logins a minute per address, 6 new plans a minute per user. The test adapts:

- 100 test accounts, created in the test database only.
- They log in once at the start of each job, 9 a minute (about 12 min for 100 accounts, 3 min for 20): two jobs share no machine, so no session either.
- No user goes above 90 requests a minute, so a 429 in these scenarios counts as an error.
- One separate check goes over each limit on purpose: that user gets 429, the others notice nothing.

**The soak test runs without you and without the laptop.** One click starts it on GitHub; 4 h and the logins stay under the 6 h limit of a job. It keeps its report as a file of the run, and stops by itself if the API dies.

## 5. P8-T6: the 27 security items

They come from the security design approved at the start of Phase 3 (SDD 6.1, 5.6.1 and 6.1.4), kept in `docs/security-checklist.md`. Today: **19 done, 4 for Phase 8, 4 not applicable.** The report gives each one as fixed, open or verified, with its proof.

| # | Item | Today |
| --- | --- | --- |
| 1 | Password rule, lock after 5 failures, session on the server | Done |
| 2 | API keys on the server only | Done |
| 3 | Roles refused by default, database rights | Done |
| 4 | HTTPS (TLS 1.2 or newer) | **B3** |
| 5 | Argon2id passwords | Done |
| 6 | Every request checked by the server | Done; NUL character: B1 |
| 7 | XSS | Done on the API; the pages' policy: **B3** |
| 8 | Security log and login alerts | Done |
| 9 | Admin routes for admins only | Done |
| 10 | Safe SQL | Done |
| 11 | Secrets outside the code | Done |
| 12 | Rate limits | Done; **checked again behind nginx in B3** |
| 13 | No cross-origin access | Done |
| 14 | Security headers | Done; HSTS: **B3** |
| 15 | Safe cookies | Done |
| 16 | CSRF | Done |
| 17 | Reset links | Not applicable: none exist |
| 18 | Upload limits | Not applicable: no uploads |
| 19 | Price checks | Not applicable: Venzini sets no price |
| 20 | No debug information | Done |
| 21 | Dependencies watched | Done; Snyk passes in CI, 2 moderate alerts in lint tools |
| 22 | Unused packages | Done |
| 23 | Hidden files not served (`/.env`, `/.git`, source maps) | **B3** |
| 24 | Git history scanned | Done; repeated in B5 |
| 25 | Leaked keys revoked | Not applicable: none leaked |
| 26 | Full review and full ZAP scan | **B5** |
| 27 | Test and report | **B5** |

**The scans.** The full ZAP scan attacks the pages and the API through nginx, on HTTPS, without a login and as each of the three roles. It runs **on GitHub, not on your laptop**, so it can go on during the soak test. The admin scan is allowed up to 80 minutes, because it must stay under our limits; I expect the same for the two others, side by side. It only ever attacks our own throwaway copy.

## 6. P8-T4: end-to-end tests

### 6.1 Use cases

All 11 use cases have a test on the mock (`e2e/AC-21.md`) and, since B4, **in a browser on the real API** (`e2e/real/<name>.spec.ts`, in Chrome, Firefox and Edge). The last column gives the file, then the beginning of the name of the test.

| Use case | Role | Mock, browser | Real API, no browser | Real API, browser |
| --- | --- | --- | --- | --- |
| UC-01 Log in | all | `login` | `auth-login`, `auth-session` | `access`: the first page and the menu of each role; a deactivated account and an unknown one. `login-refused`: 5 wrong passwords, too many tries. `session`: reload, logout, expiry, two tabs |
| UC-02 Upload resources | dispatcher | `resources` | `uc-02` | `resources`: the dispatcher saves tankers, drivers and stock; a day decided meanwhile. Refused to the manager: `read-only`: the resources saved by the dispatcher |
| UC-03 Monitor network | manager | `network` | `uc-03-04` | `network`: the page shows the answer of the API. `growth`: one marker per active station. `keyboard`: UC-03. Refused to the others: `access`: every address typed |
| UC-04 Station forecast | manager; dispatcher: totals | `forecast` | `uc-03-04` | `forecast`: 7 days of a station; totals; the dispatcher sees the totals of the warehouses and never one of a station. `keyboard`: UC-04 |
| UC-05 Generate plan | manager | `planner` | `uc-05` | `plan`: the page shows the plan of the API. `planner`: a double click makes one plan. `shortage`: SC-02 and SC-03. `keyboard`: UC-05 and UC-06 |
| UC-06 Edit | manager | `planner` | `uc-06` | `plan`: dragged onto a full tanker; onto a tanker of another warehouse; the exact maximum. `planner`: reorder, move and reset; a quantity. `keyboard`: UC-05 and UC-06 |
| UC-07 Approve | manager | `approvals` | `uc-07` | `decide`: one approval, then the rest; reject all; the dispatcher and the admin cannot decide. `approvals`: approve, reject with new resources. `two-managers`: both tests. `keyboard`: UC-07 |
| UC-08 History | all | `history` | `uc-08` | `decide`: sara.m, karim.b and nadia.a read the history (three tests); the entry of an edited delivery |
| UC-09 Users | admin | `admin` | `users` | `admin`: users: create, change, new password, deactivate, reactivate. Refused to the others: `access`: every address typed |
| UC-10 Trips | dispatcher | `resources` | `uc-10` | `resources`: trips: departure, return and cancellation. Refused to the manager: `read-only`: the trips of the page |
| UC-11 Stations | manager, admin | `admin` | `stations` | `admin`: stations (manager). `growth`: TC-SCAL-01 (admin) |

### 6.2 Acceptance criteria

| AC | Tested today by | Hole to fill |
| --- | --- | --- |
| AC-01 Access | `security-matrix` (API), mock role tests | Done: `access`: "every address typed, and the API behind it" and "every page of the menu", for each of the three roles; "without a login" |
| AC-02 Resources | `resources-*`, `uc-02` | Done: `resources`: "the dispatcher saves…"; `read-only`: "the resources saved by the dispatcher…" |
| AC-03 Network | `network` | Done: `growth`: "one marker per active station…", compared with the database, also after a station is closed |
| AC-04 Forecast | `forecasts`, `forecast-totals` | Done: `forecast`: "7 days of a station…" and "totals…", compared with the API and the database |
| AC-05 Uncertain | TC-AI-02, unit | Done: `uncertain`: "the flag on the forecast, the plan and the approvals", once on SC-06 and once on SC-07; "a station without sales…" |
| AC-06 Risk | TC-AI-02 | None. Also in the browser: `uncertain`: "23 h is high, 24 h and 72 h are medium, 73 h is low" (SC-07) |
| AC-07 Explanations | TC-AI-04b, 04c | None |
| AC-08 Constraints | TC-AI-03, 100 plans | None |
| AC-09 Shortages | TC-AI-03, SC-03 | Done: `shortage`: "the least urgent station is left out…" (SC-02), "no plan and the reason…" (SC-03) |
| AC-10 Map and edits | `plan-edits`, `uc-06` | Done: `plan`: "dragged onto a full tanker…, then reset"; `keyboard`: "UC-05 and UC-06…" (drag by keyboard); `planner`: "reorder, move and reset". Speed: B5 |
| AC-11 Quantities | `plan-quantities` | Done: `plan`: "the exact maximum is accepted and 1 L more is refused", for the tanker, the tank and the warehouse |
| AC-12 Risk analysis | TC-AI-04 | Done: `plan`: "one edit without a risk and one with a risk, in the words of the API" |
| AC-13 Overload | `decisions`, 1 L | Done: `plan`: "dragged onto a full tanker: overload, no approval on the page nor by the API…" |
| AC-14 Approval | `decisions`, `plan-rejections` | Done: `decide`: "one approval, then the rest…", "reject all…"; `approvals`; `two-managers` |
| AC-15 History | `history`, `decision-log*` | Done: `decide`: "sara.m / karim.b / nadia.a reads the history…", "the entry of an edited delivery…" |
| AC-16 Cost | `cost-calculator`, `plan-view` | None |
| AC-17 Speed | `perf:*`, API part only | TC-PERF-01 to 04 (B5) |
| AC-18 Accessibility | axe on every screen, mock | Done: `a11y`: the eight "axe" tests (every page and dialog, no violation of any level), "TC-ACC-01: without colors…"; `keyboard`: the four tests, UC-03 to UC-07; Lighthouse: 100 on four pages |
| AC-19 Trips | `trips-*`, `uc-10` | Done: `resources`: "trips: departure, return and cancellation…"; `approvals`; `read-only`: "the trips of the page…" |
| AC-20 Same data, same result | seed tests, TC-REL-01 | None |
| AC-21 MVP | the mock suite | Your signature and the recording (Q6) |

### 6.3 SRS tests that have no test of that name today

| Test | What | Proposal |
| --- | --- | --- |
| TC-USE-01 | 5 non-technical people do UC-05 to UC-07 in 10 min, 4 succeed | **Only you can do it** (Q6). I prepare the sheet in B6 |
| TC-USE-02 | Every sentence reviewed: under 25 words, no jargon | B6: a check of the lengths, and a list for you to read |
| TC-AI-05 | 28 days: Venzini's plans against a simple rule | In no task and not in the backlog. It needs the final model: **Phase 9** (Q7) |
| TC-PORT-01 | One command starts it on 3 systems | Windows (your laptop) and Linux (CI). **macOS: limit**, we have no machine for it |
| TC-SCAL-01, TC-OBS-01 | A new station is planned without code; every action is logged | Done: `growth`: "TC-SCAL-01…"; "TC-OBS-01…" (two tests) |
| TC-MAINT-01 | A second engine passes the same tests | Phase 9's model is that proof |
| TC-COMP-01 | Three browsers | Done: the whole `e2e/real` suite in Chrome, Firefox and Edge |

### 6.4 Three browsers without disturbing each other

- **In CI,** each browser already has its own machine; each now gets its own database too.
- **Inside a browser,** each test gets its **own copy of the database** (PostgreSQL copies a ready-made one) and its **own API process**, prepared while the previous test runs. The copy is removed after the test. No test sees the data, the session or the request counter of another, and the product's limits stay as they are.
- **On your laptop,** the same, with three workers.
- Most tests use the API directly behind a small web server, for speed. **A short set also goes through the real nginx container** (P8-T8), because that is what we deliver.
- **Lighthouse CI:** the login, network, planner and history pages. Accessibility must reach 95; performance is reported only at first, since GitHub's machines vary.

**How long CI takes.** Today about 13 min: the API job decides, and a browser takes 3 to 4 min. The real suite needs a database, an API build and about 2 s more per test: I expect 8 to 10 min per browser, to be measured in B4. The API job also runs the same tests twice (once plain, 4 min; once for coverage, 5 min). Removing the plain run loses no test. **Expected total: 10 to 14 min.**

## 7. P8-T9: the Ponytail pass

**First part, B7,** on `optimize-ponytail`, made from `main` after the Phase 8 pull request is merged. If something goes wrong, Phase 8 is already safe.

**Measured before and after,** by the same commands: lines of code per module, number of files, functions above complexity 10 (35 exceptions today, all from the MVP), duplication, coverage, size of the pages and of the images, number of tests, speed of a plan.

**Not touched:** the contracts' field names and sentences, the database and its migrations, the security guards, the plan validator (it must stay separate from the engine on purpose), the order of the random draws, `random.ts`, the fixtures, the forecast module.

**Proof that nothing changed.** In Phase 7, 154 complete plans were compared byte for byte (SC-01, SC-02, SC-03c, SC-04; the 10 small, 20 known and 20 new instances; the 100 of TC-AI-03). That script was not kept. **B1 writes it again as `pnpm check:same`,** before anything changes, and keeps in Git one fingerprint per plan and per forecast (every station and fuel). It runs after each module; one difference stops the work. Phase 9 needs it too, to prove that it changes the forecasts and nothing else.

A module is finished when its tests, the types, lint and `check:same` pass. No test is deleted; if a duplicate goes, the report names it.

## 8. The builds

One chat each. B1 to B6 are on `phase-8-connect`; its pull request is opened as a draft at B1, so that CI runs.

| Build | Tasks | Files | Tests | What you can try | Finishes |
| --- | --- | --- | --- | --- | --- |
| **B1 Same answers** | T1; backlog 12, 15, 20–24, 29; PL-2211; `check:same` | `packages/contracts`, `packages/sample-data`, `apps/web/src/mocks`, seed, `docker/db/init` | The shared table for all 23 endpoints, on both sides, content checked by the same schemas | The demo as before; the last admin can't be removed any more | **T1** |
| **B2 Screens on the API** | T2; backlog 1–7 | `apps/web`: settings, `vite.config.ts`, `main.tsx`, planner, approvals, history, network | Unit tests of each change; a few browser tests per slice | `pnpm db:up`, `pnpm dev:api`, `pnpm dev`: **the real Venzini in your browser**; a reload keeps your work | **T2** |
| **B3 Containers** | T3, T8; backlog 10, 11, 16, 17, 19, 27 | `apps/web/Dockerfile`, nginx, both compose files, `app.setup.ts`, `ci.yml` | HTTPS, HSTS, hidden files, the address behind the proxy, page policy; the CI job builds, starts, logs in and makes a plan | One command, then `http://localhost:8080` | **T3, T8** |
| **B4 Browser tests** | T4; backlog 26 | `e2e`, `ci.yml` | The tables of section 6, in three browsers; Lighthouse | `pnpm e2e` on the real API; watch it with `--headed` | **T4** |
| **B5 Speed and security** | T5, T6; backlog 13, 14, 18 | `perf/`, `zap.yml`, `docs/security-report.md`, pool and worker limits | k6, TC-PERF-01 to 04, ZAP, Snyk, security review | Start a 1-minute load test; read the 27-item report | **T5, T6** |
| **B6 Quality and merge** | T7, first part of T10; backlog 28; phase review and its fixes | `docs/quality-report.md`, README, coverage settings | Web coverage, sentence lengths, everything once more | Install Venzini from the README alone, as a stranger would | **T7**; Phase 8 merged |
| **B7 Ponytail** | First part of T9; backlog 25, 31–39 | `apps/api/src` except the forecast, mock handlers | `check:same` after each module; all tests | Nothing looks different: that is the point. The table before and after | Part 1 of T9 |

T7 maps the numbers to ISO/IEC 25010. Defect density needs a count of defects: `stqa-plan.md` says GitHub Issues with the label `defect`, and there are none. The defects of the phase reviews and the bugs in the prompt log are counted instead, with their source.

### 8.1 The calendar

Moved by one day on 28 December. One build at a time, B2 and B3 included.

| When | What |
| --- | --- |
| **Monday 28 December, evening** | B1, then B2 |
| **Tuesday 29 December** | B3, B4, B5. The k6 tests and ZAP run on GitHub; the soak test (4 h) can go on in the night |
| **Wednesday 30 December** | B6: the results of the soak test, the phase review, its fixes, the documents, the merge. Then Phase 9 |
| **Thursday 31 December** | B7, its pull request, the merge; the second part of T9 and T10; the release, tag v1.0.0 |

**At the same time:** the k6 tests, ZAP and CI with anything, since they don't use the laptop. **Never at the same time:** two builds, or two test suites on the laptop.

**If we are late:** the items 33 to 39 become known limits first. T1 to T8 don't move. I tell you as soon as a build is more than an hour late.

## 9. Risks and questions

### 9.1 Risks

1. **B2 is the first real contact** between the pages and the API. Unknown differences will appear; T1 comes first to find most of them.
2. **The page policy (CSP)** may break dialogs or the map: tried early in B3.
3. **One API process per test** may be too slow or too heavy in CI. Fallback: one per test file, with the counters emptied by a restart.
4. **The soak test fails in the night of Tuesday:** one repeat is possible on Wednesday, beside Phase 9, because it runs on GitHub.
5. **No reserve.** Phase 9 has Wednesday after B6; B7 and the release share the last day, 31 December.
6. **GitHub's machines are shared:** two runs may differ. That is why the short tests run twice.

### 9.2 Questions and answers

Answered on 28 December 2026.

1. **Which date does the real Venzini use?** The sample data ends on 02 Nov 2026. *Recommended: the real date.* Everything works, because forecasts start from the last day of sales, but a decision made today is dated 27 Dec 2026 for a delivery of 03 Nov. The other way, a false date inside the server, would also falsify the decision log, the sessions and the locks. **Answer: the real date.**
2. **HTTPS on your own computer?** The SDD asks for plain `http://localhost:8080` locally and HTTPS elsewhere; you asked for HTTPS and HSTS. *Recommended: both.* 8080 stays plain and answers only on this computer; 8443 is HTTPS with HSTS and a home-made certificate, so the browser shows a warning once. A real certificate needs a real address. **Answer: both, 8080 plain and 8443 HTTPS.**
3. **The old demo tests: keep them in one browser only?** *Recommended: yes,* Chrome on every change, all three before the release. The new tests on the real API run in all three. **Answer: yes.**
4. **T9 and T10 in two parts, around Phase 9, as in the table at the top?** *Recommended: yes.* v1.0.0 is then tagged once. **Answer: yes.**
5. **The backlog proposals of section 3, with four known limits (8, 9, 40, 41) and the purge: agreed?** *Recommended: yes.* Tell me the numbers you want to change. **Answer: yes, with these known limits.**
6. **Can you find 5 non-technical people for 10 minutes each, on 29 or 30 December?** The SRS asks for it, and AC-21 also waits for your signature. *Recommended: yes, even 3.* With fewer than 5 the report says so; I never invent a result. **Answer: open; the user looks for the people and answers later.**
7. **TC-AI-05, 28 days against a simple rule: in Phase 9?** *Recommended: yes,* with the final model. It has no pass mark, only a difference to report. **Answer: yes.**
8. **20 users as normal use and 100 as the extreme?** *Recommended: yes.* No document gives a number. **Answer: yes.**
9. **Can the laptop stay on tonight for the soak test, 4 hours, plugged in and without sleep mode?** *Recommended: yes.* **Answer: no. All the k6 tests of B5 (load, stress, spike, soak) run on GitHub Actions, started by hand, each in its own job, the short ones twice.**

## 10. The number of tests today

Counted on 5865dec: the unit and API tests by running them today, the browser tests from the list of Playwright and the CI run of this commit.

| Command | Package | Tests |
| --- | --- | --- |
| `pnpm test` | `packages/contracts` | 107 |
| | `packages/sample-data` | 73 |
| | `apps/web` | 293 |
| | `apps/api` (unit, engines and AI evaluation) | 1,317 |
| | **Subtotal, the unit tests of the product** | **1,790** |
| | `packages/config` (our lint rules) | 2 |
| | `test:guard` (the guard of the review agents) | 82 |
| | **Everything `pnpm test` runs** | **1,874** |
| `pnpm test:api` | `apps/api`, through HTTP and PostgreSQL | 1,487 |
| `pnpm e2e` | 88 tests × 3 browsers | 264 (263 run, 1 skipped in Firefox) |
| `pnpm test:cov` | The tests of contracts, sample-data and the API once more, with coverage | 0 new |

**Different tests in all: 3,449** (each browser test counted once).

**Why 1,857 and then 1,790.** The two reports did not count the same thing. No test was removed; 17 were added.

| | Report of Build 4b (commit 23f9e42) | Phase 7 review (commit 8d33c56) |
| --- | --- | --- |
| contracts, sample-data, web, API | 98 + 73 + 286 + 1,316 = 1,773 | 107 + 73 + 293 + 1,317 = 1,790 |
| lint rules and agent guard | 2 + 82 = 84 | 84, **left out of the report** |
| Total | **1,857** (reported) | 1,874 |
| Reported | 1,857 | **1,790** |

Both lines come from the CI logs of the two commits. From now on every report gives the unit tests of the product (1,790 today) and names the 84 others apart.

## Progress

Build 5, 29 December 2026, from 12:53. Removed before the last commit.

- [x] Required checks: Docker and Demo (chromium) added to the rule "Protect main".
- [x] 1. The keyboard drag: cause found and fixed, with a test.
- [x] 2. Items 13 and 14, and the slow plan.
- [x] 3. k6 scripts, docker-compose.perf.yml, Speed workflow; smoke test on the laptop.
- [ ] 4. Load, stress, spike, twice (branch perf/short, run 52521956370).
- [ ] 5. TC-PERF-01 to 04 (branch perf/checks).
- [ ] 6. Full ZAP scan (branch zap/full, run 52521971733).
- [ ] 7. Snyk, Git history, security review (running).
- [ ] 8. The two reports.
- [ ] 9. Soak test, last (branch perf/soak).
