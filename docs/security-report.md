# Security report of Venzini v1 (P8-T6)

29 December 2026, branch `phase-8-connect`. The 27 items come from the security design approved at the start of Phase 3 and are kept in [security-checklist.md](security-checklist.md), with the details of each test.

**Fixed**: something was wrong or missing and was repaired in Phase 8. **Verified**: it was already there, and the proof was run again in Phase 8. **Open**: known and not repaired. Nothing is "verified" without a test, a command or a file.

## Summary

| Fixed | Verified | Does not apply | Open |
| --- | --- | --- | --- |
| 7 | 16 | 4 | 0 |

**No High and no Medium finding is known in the product.** One High alert is open in the Python tools of `ml/`, which are not in the product: see "Since this report". The review of the whole application found 4 Low, all fixed. The full ZAP scan found one High, which is a false alarm, and otherwise only information, one of which led to a repair. One error 500 at the login was also found, and repaired. The 21 parts of the second scan are complete, with only information, so item 26 is closed (Entry 144). [The scan of version 1.0.0](#third-scan-version-100) is complete too, with the same result.

## Since this report (31 December 2026)

- **LightGBM 4.7.0, CVE-2026-92786 (High), open, accepted.** A model file made on purpose can write outside its memory when the effect of each input is calculated (`pred_contrib`, SHAP). No corrected version exists.
  - It is only in `ml/requirements.txt`, the tools that trained the model. The product and its images contain no Python and no LightGBM.
  - Our code loads only the three model files of the repository and never uses `pred_contrib`. The rule is in [ml/README.md](../ml/README.md): never load a model file from somewhere else.
  - Dependabot alert 11 stays open on GitHub until a corrected version exists ([backlog](backlog.md)).
- **The model file of the API** (`fc-ml-1.0.0.json`): its fingerprint (SHA-256) is checked when the API starts. A changed or missing file stops the start, with the way back in the message. No request can choose the file or the engine.
- **The last review** (Phase 9, the Ponytail pass, the 28-day simulation): 0 High, 1 Medium, 3 Low, no secret. The Medium was that this alert was written nowhere ([reviews/release/security.md](reviews/release/security.md)).

## The 27 items

The API tests are in `apps/api/test/api`, the container tests in `e2e/stack`. Both run in CI on every pull request (jobs API and Docker).

| # | Item | State | Proof |
| --- | --- | --- | --- |
| 1 | Password rule, lock after 5 failures, session on the server | **Fixed** (SEC-P8-02) | `auth-credentials`, `auth-login`, `auth-session.e2e-spec.ts`. Ten wrong passwords sent together were all checked; now 5 are, then the login is locked (new test in `auth-login`) |
| 2 | API keys on the server only | Verified | gitleaks in CI; the web build reads no secret (`apps/web/src/build.test.ts`) |
| 3 | Roles refused by default, database rights | Verified | `security-matrix`, `security-guards`, `production-app` and `database-roles.e2e-spec.ts` |
| 4 | HTTPS, TLS 1.2 or newer | **Fixed** (P8-T3) | `outside.spec.ts`, test "TLS 1.2 and 1.3 only" |
| 5 | Argon2id passwords | Verified | `password-hasher.spec.ts`, `auth-credentials.e2e-spec.ts` |
| 6 | Every request checked by the server | **Fixed** (NUL character, P8-T1; `\` in a login, P8-T6) | `security-attacks.e2e-spec.ts` and the tests of each endpoint |
| 7 | XSS | **Fixed** (policy of the pages, P8-T3) | `pages.spec.ts` opens every page and dialog under the policy; `security-attacks.e2e-spec.ts`; the lint ban on `dangerouslySetInnerHTML` (`packages/config/eslint.config.test.mjs`) |
| 8 | Security log and login alerts | Verified | `security-log.e2e-spec.ts` |
| 9 | Admin routes for admins only | Verified | `users.e2e-spec.ts`, `security-matrix.e2e-spec.ts` |
| 10 | Safe SQL | Verified | `security-attacks.e2e-spec.ts` (injection in every parameter); ZAP below |
| 11 | Secrets outside the code | Verified | gitleaks; Compose stops when a password is missing (`docker-compose.yml`) |
| 12 | Rate limits | **Fixed** (SEC-P8-01) | `security-guards`, `auth-login.e2e-spec.ts`; `outside.spec.ts`, "a flood from one address stops at nginx" (new) and "each address has its own login limit"; the `limits` run of the [performance report](performance-report.md) |
| 13 | No cross-origin access | Verified | `security-guards.e2e-spec.ts` |
| 14 | Security headers | **Fixed** (HSTS, P8-T3; `no-store` on the API, P8-T6) | `outside.spec.ts`: every header once, on the pages and the API |
| 15 | Safe cookies | Verified | `auth-login.e2e-spec.ts`, `login.spec.ts` |
| 16 | CSRF | Verified | `csrf.guard.spec.ts`, `security-guards.e2e-spec.ts` |
| 17 | Reset links | Does not apply | None exist: only the admin sets a new password |
| 18 | Upload limits | Does not apply | No uploads |
| 19 | Price checks | Does not apply | Venzini sets no price (SRS §20) |
| 20 | No debug information | Verified | `swagger`, `errors` and `security-attacks.e2e-spec.ts` |
| 21 | Dependencies watched | Verified | CI job Security: `pnpm audit` and Snyk (8 projects), 0 High or Critical, 31 Dec 2026; Dependabot. For the pnpm packages; the Python tools of `ml/` have one open High alert, see above |
| 22 | Unused packages | Verified | `pnpm knip` in the same job |
| 23 | Hidden files not served | **Fixed** (P8-T3) | `outside.spec.ts`, "hidden files, source maps, Swagger and versions are not there" |
| 24 | Git history scanned | Verified | gitleaks 8.30.1 on the whole history, 31 Dec 2026: 339 commits, no leak |
| 25 | Leaked keys revoked | Does not apply | Item 24 found none |
| 26 | Full review and full ZAP scan | Verified (Entry 144): the review is done, the 21 parts of the scan are complete | [reviews/phase-8/security.md](reviews/phase-8/security.md) and the scan below |
| 27 | Test and report | Verified | This report |

## The review of the whole application

The review agent read the whole application once: **0 High, 0 Medium, 4 Low, no secret**. All four are fixed.

| Finding | What could happen | Repair |
| --- | --- | --- |
| SEC-P8-01 | Requests refused before the rate limit (401, 403) were not counted, and each wrote log lines: a flood could fill the disk | nginx lets through 200 requests a second from one address; container logs stop at 50 MB each, a log file of the API at 50 MB |
| SEC-P8-02 | Passwords sent at the same moment were all checked before the lock | One check at a time for a login |
| SEC-P8-03 | The ZAP script could be green without a real scan | It fails when ZAP did not finish, saw nothing, or lost its session |
| SEC-P8-04 | In CI, the Snyk and Sonar tokens were readable by every step of their job | Each token goes only to its own step; CI may only read the code |

The API container now has the same protection as the one of nginx: it can write only its logs and `/tmp`, and has no special right.

Earlier findings: all fixed, except three accepted limits. SEC-P5-01 (the daily clean-up of old rows) was the third one and is fixed since Entry 143.

| Finding | Accepted limit |
| --- | --- |
| SEC-P5-02 | The total of a warehouse that served a single station would show the forecast of that station; every warehouse serves at least 6 |
| SEC-P7-01 | An edit that calculates a new plan counts in the limit of 120 requests a minute, not in the 6 new plans a minute |
| SEC-KL-01 (Low) | Someone who has the database password of `venzini_app` could change the dates of an undecided plan, so that the daily purge deletes it with its edits, or releases forecasts more than 30 days old. No request to the API can do it; decided plans and the decision log stay protected. The fix would change the approved rules of the purge and protect only recent edits. Accepted by the user (Entry 144) |

## Two limits added in this build

- **A blocked query** is stopped by PostgreSQL after 10 s, the wait for a lock included, and its connection is free again (`database-time-limit.e2e-spec.ts`: a page and a plan that wait for a locked table).
- **A plan too large for the memory** ends only its own worker thread: the answer is ERR-PLAN-03, and the health check still answers (`plans-worker.e2e-spec.ts`). The limit is 128 MB; a plan of 100 stations needs 16 MB, one of 300 stations 24 MB (the table is in the [performance report](performance-report.md); `pnpm --filter @venzini/api perf:memory`).

## The full ZAP scan

ZAP 2.17.1 attacks a throwaway copy of Venzini on a GitHub machine, through nginx on HTTPS: the pages and the API, without a login and as each of the three roles. The rate limits stay on, so it sends one request every 0.6 s.

### First scan, not complete

Run [52521971733](https://github.com/midozouari/venzini/actions/runs/52521971733), commit 6a0c06e, before the repairs of SEC-P8-01 to 04. Its reports are kept with the run.

| Part | Without login | Manager | Dispatcher | Admin |
| --- | --- | --- | --- | --- |
| Pages | Complete | Stopped at 40 min | Complete | Stopped at 40 min |
| A plan and its edits, decisions, limits | Complete | Complete | Complete | Complete |
| Network, forecasts, history, resources, trips | Stopped at 40 min | Stopped at 40 min | Stopped at 40 min | Stopped at 40 min |
| Users, stations, reference, health, me | Stopped at 40 min | Stopped at 40 min | Stopped at 40 min | Stopped at 40 min |
| New plan | Not scanned | Stopped at 40 min | Not scanned | Not scanned |

"Stopped" means that our own time limit ended the attacks before every rule had run. The job was green all the same; now it fails.

In every part the session was still valid at the end, the health check answered 200, and no answer was a 5xx.

| Level | Rule | Finding | What it is |
| --- | --- | --- | --- |
| **High** (medium confidence) | 40018 SQL Injection | `POST /auth/login`, once, without login | **False alarm.** ZAP sends a true and a false condition and compares the answers. It got 401 and 429, because its second try was over our 10 logins a minute. Without the limit both get the same 401 (`security-attacks.e2e-spec.ts`, "the pair of ZAP rule 40018 on the login"), and the login uses no SQL text of ours |
| Information | 10111 Authentication Request Identified | `/auth/login`, `/users` | ZAP has recognised the login. Nothing to repair |
| Information | 10027 Suspicious Comments | The JavaScript file of the pages | **False alarm:** the letters "DB" next to a web address inside a library, not a comment |
| Information | 10109 Modern Web Application | The pages | Says that the pages need JavaScript |
| Information | 10015 Cache-control | The pages and some answers of the API | The pages answer `no-store`. **The API sent no such header**, so the browser could keep an answer after the logout, for example the list of accounts. Repaired: nginx now adds `no-store` to every answer of the API (`outside.spec.ts`, "the API: every security header once") |
| Information | 10104 User Agent Fuzzer | The start page and the plans | The answer differs with another browser name. For information |
| Information | 10024 Sensitive Information in URL | `GET /decisions?user=…` | The word "user" is the name of a filter of the history. ZAP looks for that word; the value is a user's name or ID, never a password |

### The login, alone and slowly

Run [52525731933](https://github.com/midozouari/venzini/actions/runs/52525731933), commit 28a68b7, one request every 6.3 s, under our limit of 10 logins a minute. Rule 40018 finds nothing any more. It stopped at 40 minutes too.

**It found one error 500 of Venzini**, which ZAP itself did not list: a login name that ends with `\` (a wrong use of `ILIKE` in the search of the login). A name with `\` was also never locked after five wrong passwords. No account was exposed: `%` and `_` never matched another login, because the name is compared again exactly. **Repaired**, with three tests that fail without the repair (`security-attacks.e2e-spec.ts`, "the characters of a LIKE pattern in a login"). A scan with an answer 5xx now fails.

### Second scan

Run [52531343620](https://github.com/midozouari/venzini/actions/runs/52531343620), commit 0443f1a: 21 parts, new plans as each role, 2 hours of attacks at most for each part. 20 parts were complete; the last one ran again alone and is complete too. **The 21 parts are complete.**

| Part (minutes of attacks) | Without login | Manager | Dispatcher | Admin |
| --- | --- | --- | --- | --- |
| Pages | 5 | 127 (second run) | 31 | 92 |
| Users, stations, reference, health, me | 79 | 79 | 79 | 79 |
| Network, forecasts, history, resources, trips | 62 | 62 | 61 | 62 |
| A plan and its edits, decisions, limits | 27 | 26 | 27 | 27 |
| New plan | 65 | 62 | 66 | 65 |
| Login, alone and slowly | 60 | | | |

- **The login** ran again in run [52535134691](https://github.com/midozouari/venzini/actions/runs/52535134691), commit 455a1b5, because the repair of `\` came after the start. The first one met the known error 500 once; **the second one is complete, with no 5xx.**
- **The pages as the manager** first reached our own limit: "Attacks: 120 minutes, limit 120". There was no 5xx, and the session still answered 200 at the end. A manager sees the most screens, so ZAP has the most to attack. A part may now attack for 330 minutes. It ran again alone on 29 December, on commit c3270e8: run [52583694320](https://github.com/midozouari/venzini/actions/runs/52583694320), 2 h 18 in all. **It is complete:** 127 minutes of attacks, under the limit; every job of ZAP finished; the session and the health check answered 200 at the end; 13,680 answers, no 5xx. It has four findings, all "Information" and already explained in the table below: 10104 (3 times, the start page), 10015 (5 addresses, all with `no-store`), 10109 (2) and 10027 (1, the same letters "dB").
- In the 20 complete parts and the second login, the session was valid at the end, the health check answered 200, and no answer was a 5xx (but for the login error above).

**Every finding is of the level "Information". No High, no Medium, no Low.**

| Rule | Finding | Parts | What it is |
| --- | --- | --- | --- |
| 10104 User Agent Fuzzer | The pages, `/resources`, `/plans`, `/auth/login` | 20 and the second login | ZAP says that some answers differ when it gives another browser name. No code of Venzini reads that name, except to store it with the session. Nothing to repair |
| 10015 Cache-control | The start page and answers of the API | 11 | ZAP asks to check `no-store`. It is the strictest value, and it is there since P8-T6. Nothing to repair |
| 10111 Authentication Request Identified | `POST /auth/login`, `POST /users` | 6 and the second login | ZAP has recognised a password field. Nothing to repair |
| 10024 Sensitive Information in URL | `GET /decisions?user=…` | 4 | The word "user" is the name of a filter of the history, never a password |
| 10027 Suspicious Comments | The JavaScript file of the pages | 4 | **False alarm:** the letters "dB" are a variable name in the shortened code, not a comment |
| 10109 Modern Web Application | The pages | 4 | Says that the pages need JavaScript |

### Third scan, version 1.0.0

Run [52996852337](https://github.com/midozouari/venzini/actions/runs/52996852337), 31 December 2026, commit db9a7b4: the same 21 parts, with a limit of 330 minutes of attacks for each. Between this commit and the tag `v1.0.0`, the code of the product did not change: only the version numbers, one test and the files of the release.

**The 21 parts are complete.** In each one ZAP finished its whole plan, under the limit.

| Part (minutes of attacks) | Without login | Manager | Dispatcher | Admin |
| --- | --- | --- | --- | --- |
| Pages | 5 | 127 | 32 | 97 |
| Users, stations, reference, health, me | 79 | 79 | 79 | 79 |
| Network, forecasts, history, resources, trips | 62 | 62 | 61 | 62 |
| A plan and its edits, decisions, limits | 27 | 26 | 27 | 27 |
| New plan | 65 | 62 | 66 | 66 |
| Login, alone and slowly | 60 | | | |

- **No answer 5xx** in the 106,343 answers of nginx.
- The health check answered 200 at the end of every part, and the session was still valid at the end of the 15 parts with a login.

**Every finding is of the level "Information". No High, no Medium, no Low.** They are the same six rules as in the second scan, and the explanations above still hold: 10104 (21 parts), 10015 (11, every address with `no-store`), 10111 (6, the login included), 10024 (4), 10027 (4, the same letters "dB") and 10109 (4). Nothing to repair.
