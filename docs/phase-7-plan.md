# Phase 7: edits, risks, limits, decisions and history

Build work: **done on 27 Dec 2026** (Builds 1 to 4b, Entries 126 to 130). Phase review: ready to merge, 0 blockers, 13 of its 22 findings fixed (Entry 131).

Status: **approved on 26 Dec 2026** (prompt log, Entry 126; proposed in Entry 125), with "yes" to the seven questions of section 7:

1. The manager can still edit once some deliveries are decided; an approved delivery changed by the edit returns to pending.
2. An edit whose second trip would return after 22:00 is refused, with a clear text.
3. When one tanker is overloaded, deliveries of other tankers can be approved; "Approve all" stays blocked.
4. After a reset, the manager's fixed litres stay; "Make a new plan" clears them.
5. The seeded draft PL-2211 cannot be edited; it leaves the seed in Phase 8.
6. Queue limit: one job per user, at most 5 waiting, else 429 ERR-API-02.
7. Two new columns on `plan` and the new texts of section 2.

Scope: API-13 to API-18 in `apps/api`. Not in this phase: connecting the screens (Phase 8), the machine learning model (Phase 9).

## 0. The plan in short

- **Reorder and move** only recalculate the tankers they touch. They never use the queue. They are always stored, with their risks, except when a second trip would end after 22:00 (Q2).
- **A quantity edit and a rejection** make a new optimal plan, with the queue and the worker, like API-11.
- **Two new columns on `plan`** carry everything: `inputs` (what the plan was calculated from) and `constraints` (what the manager fixed or rejected for the day).
- **One status rule** and **one "approval kept" rule** (D-23) serve every write.
- **Every write** takes the day lock, then the plan's row lock, then checks the version.

## 1. Decisions

### a. What the validator checks on an edited plan

**Recommendation: the same validator, with each broken rule tied to its trip or stop.** It runs every check, then sorts what it finds:

| Group | Rules | On an edited plan |
| --- | --- | --- |
| Arithmetic | AC-16, BR-25, FR-78, compartments that add up (part of BR-31) | Never broken |
| May break by an edit | BR-06, and BR-31 "does not fit" → RISK-01 on that trip; BR-07 → RISK-03 on that stop | Broken rules = risks shown, **both ways**: a broken rule without its risk, or a risk without its broken rule, refuses the edit |
| Never touched by an edit | BR-04, BR-05, BR-08, BR-17, BR-18, BR-23, BR-24, FR-35, FR-38, QTY, COMPLETE, TPL-FB-01 | Never broken |

- RISK-02 has no hard rule behind it, so the validator recalculates it itself (arrival after stockout, and not already so in the optimal plan). RISK-04 to 07 are comparisons, not broken rules: unit tests cover them.
- A failed check stores nothing: 500 ERR-SYS-01, edit undone (FR-57). A failed check on a re-plan stays ERR-SYS-02, as for API-11.
- `Violation` gets a target (tanker and trip, or station). Without it, "the same trip" cannot be compared.
- Reason: SRS FR-56 and D-02 (an overloading move is accepted), FR-67, BR-21; SDD 5.9.6 (Eq. 30 to 32).

**What the check compares with: `plan.inputs`.** A stored plan does not keep the exact stockout time per fuel, the windows, the stock or the tank levels. If an edit read today's values, a changed price or window would appear as a risk of the edit. So each new plan keeps the exact `RoutingProblem` it was calculated from (already plain JSON). It also saves the forecast calculation at every edit (NFR-01) and records the plan's inputs (AI-18).

### b. Reorder and move

**Recommendation: the edited trips follow the same time rule as the optimal plan.**

- **Departure:** earliest possible (05:00, or the first trip's return + 30 min), then as late as possible without changing the return, a window or a stockout status (P6-T2). If a window is already missed, the tanker leaves at the earliest. So undoing an edit by hand gives exactly the optimal numbers again. (SDD 5.9.6 uses Eq. 20 and 21; FR-78.)
- **The tanker's second trip** counts as touched: it is recalculated whenever the first trip changes, and always leaves after the reload (BR-23, Eq. 22). Its late stops appear as RISK-03 or RISK-04.
- **Second trip back after 22:00:** no risk type exists for it (SRS 6.12 has seven). Hiding a broken rule is not acceptable, so **the edit is refused** with 422 ERR-PLAN-03 and its own text: "This change can't be made: the second trip of tanker T-02 would return after 22:00." (Q2)
- **An emptied trip stays in the plan, empty** (0 km, 0 min, 0 L, $0), so the manager can move the station back: `to_route_id` needs a route, and FR-77 names "moving a station back". An empty first trip does not delay the second. An empty trip never reaches the dispatcher (API-P3 needs an approved stop). The mock does the same.
- **Dropped where it was:** nothing is written, same version (FR-55 alternative flow, mock).
- **First edit:** the plan is copied (kind `edited`, parent = the optimal plan, SEQ-03). The copy gets **new route and stop IDs** (they are unique in the database). Later edits keep them.
- **RISK-01 when the total fits but the compartments do not** (Eq. 30): "Remove 0 L" would be wrong. The excess is the fewest litres to remove so that the load fits, with a second text naming the compartments.

### c. Quantity edit

**Recommendation: `fixedL` on a fuel request, which the engine must deliver exactly or not at all.**

*Engine* (`alg04-1.1.0`):
- A fixed fuel is never rounded, reduced or capped. Capacity, compartments, windows, stock, home warehouse, trips and hours stay as they are. Litres may be any whole number (FR-58), so 7,001 L is possible.
- Warehouse of a station with fixed litres: the closest one with 100 L of the deciding fuel **and the full litres of every fixed fuel**. (Small reading of BR-17: "no stock left" becomes "not enough left".)
- The objective gets a first key: fixed fuels not delivered. It is always 0 without fixed litres, so **every existing plan stays identical** (checked on SC-01 to SC-04, the 10 and 20 instances and TC-AI-03).
- Order: the usual priority order. If a fixed fuel is left out, one second try with the fixed stations first. If it is still left out: ERR-PLAN-03.
- Validator: a fixed fuel must have exactly its litres. For that fuel only, "not above the request" and BR-05 (safety stock) are not checked, because the manager chose. BR-04, 06, 07 and 08 always are.
- Litres 0: the fuel is not delivered but its row stays (`final_l` 0), so it can be raised again. 0 for every fuel removes the stop (FR-58). The station is then listed as unserved with "the manager set its quantity to 0"; only "Make a new plan" brings it back.

*ERR-PLAN-03 names* the station, the fuel, the litres and the furthest check reached, with the Phase 6 texts: "ST014 Petrol 95 7,000 L: no tanker has room …". The engine is a heuristic, so it can refuse a plan that exists. A test sets every stop of SC-01 to SC-04 to its maximum and counts wrong refusals; if there is one, the search also starts from the current routes.

*How long litres stay fixed* (kept in `plan.constraints`):

| Then | Fixed litres | Reason |
| --- | --- | --- |
| Another quantity edit | Kept; the same fuel is replaced | FR-59 "edited quantities are kept fixed" |
| Reorder or move | Kept | Same plan (BR-12) |
| Reset | **Kept** | FR-60 removes "route edits since the last optimal plan", and that plan already holds them |
| Rejection | Kept | FR-82 leaves out one station; the manager did not withdraw the other choices |
| "Make a new plan" (API-11) | **Cleared** | A fresh recommendation; the only way to drop them all |

- `recommended_l` keeps the system's value through re-plans; `final_l` is the manager's (TBL-21).
- The maximum (ALG-07) is calculated again inside the write, on the plan being edited. The re-plan then uses the **newest** resources and tank levels, so it can still answer ERR-PLAN-03.
- Route edits exist and `confirm_replace_route_edits` is missing → 400 ERR-VAL-01 on that field (mock).
- An edit to 0 that would leave a partly decided plan with nothing pending is refused (400 ERR-VAL-02: "reject the delivery instead"). Otherwise an edit, not a decision, would close the day (FR-71).

### d. Rejection of one delivery

**Recommendation: remember it in `plan.constraints.rejected`, copied from plan to plan.** Each item holds the station, its risk, its hours and its undelivered fuels.

- Every re-plan of the day removes these stations from the problem **after** the ranking, so the other ranks do not move. They are listed as unserved with TPL-UNS-02.
- No plan can bring a station back: once a delivery is rejected the plan is partly decided, and API-11 refuses it (P6-T5). Edits, resets and re-plans copy the list.
- **Approvals:** one function compares the replaced plan with the new one. An approval is kept only if the station, tanker, arrival minute and every `final_l` are the same (D-23, SM-02); otherwise it returns to pending. The approvals always come from the plan being replaced, never from an older one.
- **Several rejections in a row:** each starts from the current plan and adds one station. An approval lost at the first is not found again at the second.
- **Old plan:** the stop becomes `rejected`, the plan `partly_decided` and no longer current. It never becomes `decided`, even if this was its last pending stop.
- **Route edits are replaced** by the new optimal plan (FR-82), without a confirmation flag in API-15. The screen's confirmation should say so (Phase 8).
- **Next day:** a rejected station is not "carried over" (TPL-UNS-02 does not promise it, unlike TPL-UNS-01). `carriedOver` must leave it out, because it now appears in `unserved`. Its falling stock raises its rank anyway.
- SEQ-05 calculates inside the transaction. As in P6-T5, we calculate outside it and check again under the lock.
- No plan possible → 422 ERR-PLAN-03 with a rejection text; rejection, log and plan unchanged.

### e. Which plan is "optimal" in the comparison

**Recommendation: the parent of the edited plan, and only for an edited plan.**

| After | Current plan | Compared with | `comparison` |
| --- | --- | --- | --- |
| Generate | optimal | – | null |
| Reorder, move | edited | its parent, the optimal plan it was copied from | filled |
| Quantity edit | new optimal, parent = the plan it replaced | itself: the baseline becomes this plan (FR-59, SEQ-04) | null |
| Reset | **the parent becomes current again**, with a higher version | – | null |
| Rejection | new optimal, parent = the plan it replaced | – (the `replan` summary compares the two) | null |

- For an optimal plan the parent means "the plan it replaced" (TBL-18), so the code must test `kind`, not only `parent_plan_id`.
- Reset brings back the same rows, so FR-60 "matches exactly" is true by construction. Its version is the edited plan's + 1, so an old tab is refused.
- The comparison is calculated when read, from the two stored totals. Unknown cost: the cost fields are null and RISK-07 is not raised.
- FR-64 also asks why the edited version was not the optimal one. TPL-WHY-01 exists but nothing shows it: `comparison.why` carries it, only when it is true (cheaper and shorter), else null.

### f. When the day is decided and locked

**Recommendation: one status function, used after every write.**

1. No pending stop, and at least one decision for the day (an approved or rejected stop, or a rejected station) → `decided`: the latest resource version is locked in the same transaction (BR-30, SEQ-06).
2. Otherwise, at least one such decision → `partly_decided`.
3. Otherwise `edited` or `draft`, from the plan's kind.

- **Everything rejected one by one:** the last re-plan has no stop, and the list of rejections is not empty → decided, locked, no trips (FR-82 alternative flow).
- **Last pending stop rejected, freed space serves another station:** that station is pending, so the day stays open.
- **A plan with no stops and no rejection** (nobody needs fuel): stays `draft`, never locks. Nothing is dispatched, and without a manager's decision nothing is final (BR-01). API-16 answers 409 ERR-VAL-04 with its own text, "This plan has no delivery to decide."
- **Order of writes:** stops, log entries, then `decided`, then the day lock flag. The P2-T4 trigger refuses any later change.
- **Reject all** does not re-plan (API-16). Known limit: a trip with approved and rejected stops keeps its planned km, times and cost, so its time gap (FR-84) can look too good.

### g. The decision log

**Recommendation: snapshots with names, not only IDs, checked by a strict schema before the write.**

- **Action snapshot:** station ID and name, window, tanker and capacity, trip, stop order, driver, warehouse, arrival, each fuel with its name and litres, risk level, hours to stockout, reason. The keys the History page reads keep their names.
- **Plan snapshot:** totals, counts, and each route with its stops.
- `original_recommendation` = the same stop in the optimal plan, with `recommended_l`. `final_version` = the stop as decided, with `final_l`, plus the manager's name (accounts can be renamed).
- `edits`: the reorder and move edits of the current plan, plus the quantity edits still in force. Each has its sentence (TPL-HIST-01 to 03) and its before and after values. Empty after a reset.
- `was_edited`: true for an edited plan **or** when litres are fixed (AI-07: every override is logged). The mock says false after a quantity edit.
- `risks_shown`: every risk of the plan at that moment. `input_versions`: resources, data and the five model versions. `correlation_id`: the one of the request.
- Rejection: `cost_diff_pct` null, label "not dispatched". `cost_diff_usd` is calculated when read.
- One entry per action, plus one plan entry for API-16 only (5 actions → 6 entries).
- **Failed write:** the log is written in the same transaction as the status, the new plan and the lock. Any unexpected failure of that transaction rolls everything back and gives 500 ERR-SYS-04, level `fatal`, cause in the log only. A failure of the calculation before it stays ERR-SYS-01.

### h. Queue, locks and speed

| Action | Queue and worker | Locks |
| --- | --- | --- |
| Reorder, move, reset | No | Day lock + row lock |
| Limits (API-14) | No | None (read) |
| Approve, approve all, reject all | No | Day lock + row lock |
| Quantity edit, reject one | **Yes** | Both, only to write |

- **The row lock alone is not enough.** API-11 reads the current plan, then replaces it. An edit that commits in between would be lost silently. With the day lock first, they run one after the other. Nobody calculates while holding it, except the few milliseconds of an edit.
- Order of refusals (mock): unknown plan 404, replaced plan 409 ERR-API-03, decided 409 ERR-VAL-04, wrong version 409 ERR-API-03.
- **NFR-01** covers "a reorder or move" only. API budget: 250 ms at the 95th percentile of the 1 s, the rest for the browser (SDD 5.10.1). Measured on 100 scripted edits with the seed, and again on the 100-station network. A quantity edit or rejection follows NFR-19 (10 s); API-11 takes 458 ms today at the 95th percentile.
- **SEC-P6-03 becomes worse and part of it is needed now.** Edits and decisions have the general limit of 120 requests per minute, not the 6 of API-11. A successful re-plan changes the version, so repeated copies stop at once. A re-plan that *fails* with ERR-PLAN-03 changes nothing and can be sent 120 times a minute. **Recommendation:** check the version before queueing and again at the turn; **one job per user** and at most 5 waiting, else 429 ERR-API-02 "Too many requests. Please wait a moment." The query time limit stays in Phase 8.

### i. Backlog items

| Item | When | Reason |
| --- | --- | --- |
| CQ-P6-02 split the validator | **First, Build 1** | The groups of point a and the targets need it |
| CQ-P6-16 `VenziniError` options | **First, Build 1** | Phase 7 adds five second texts |
| CQ-P6-06 split `planningProblem` and `planRows` | **Build 1** | Re-plans add rejected stations and fixed litres |
| CQ-P6-05, CQ-P6-08 one `costFromStored` | **Build 1** | Edits read stored costs back |
| `comparison` always null | Build 2 | Comes with API-13 |
| QA-P6-05 race tests | Build 2 | Needs the first real edit |
| SEC-P6-03 queue limit | Build 3 | Point h |
| Parity table without 409 | Build 4 | Needs real decisions |
| SEC-P6-05 NUL in free text: **only the new `note`** and `q` | Build 4 | Other fields stay in Phase 8 |
| Everything marked Phase 8 or P8-T9 | Later | Phase 7 does not need it |

## 2. Data and contracts

**One migration (Build 1), only additions,** both on `plan`: `inputs jsonb null` (the `RoutingProblem`) and `constraints jsonb not null default '{}'` (fixed litres with their recommended value and edit ID; rejected stations). Strict schemas, parsed when written and read. The decided-plan trigger compares whole rows, so both become read-only too. `inputs` is never read by API-12 or API-P2.

**Plans without `inputs`** (the seeded draft PL-2211 and older ones): approve, reject and "Make a new plan" work. Edits and limits answer 422 ERR-PLAN-03, "Make a new plan first." (Q5)

**Contracts:** cost fields of `Comparison` nullable, and `why`; strict snapshot schemas; TPL-EDIT-01 second text, TPL-LIM-02 to 04, TPL-HIST-01 to 03, TPL-UNS-02, the "set to 0" text; second texts for ERR-PLAN-03 (second trip, rejection, no inputs), ERR-PLAN-04 (compartments) and ERR-VAL-04 (nothing to decide). The catalogue version goes up. The web app changes only where a nullable cost must compile.

## 3. Builds

Each build ends with every check of CLAUDE.md, `test:api` and `test:cov`, then a commit and a push.

| Tracker task | Content | Builds |
| --- | --- | --- |
| P7-T1 | Edits (API-13: reorder, move, quantity, reset) | 1, 2, 3 |
| P7-T2 | ALG-06 Risk analysis (edit against optimal, overload blocks approval) | 1, 2 |
| P7-T3 | ALG-07 Limits (API-14: maximum quantity and binding limit) | 1, 2, 3 |
| P7-T4 | ALG-08 Explanations (template catalogue filled with data values) | 1 |
| P7-T5 | Decisions (API-15, API-16: one transaction with the log) | 3, 4 |
| P7-T6 | History (API-17, API-18) | 4 |
| P7-T7 | Tests and CI (version conflicts, log immutability, decision tables, coverage) | 2, 3, 4 |

### Build 1: groundwork and calculations (P7-T1 to T4, no endpoint)

- **Refactors first, no result changes:** the four items of point i. `plan-validator.ts` becomes `engine/validator/` (loads, times, stock, costs, view); only `routing-types` is imported.
- **New files:** the migration; `routing/engine/recalculate.ts` (some tankers' trips → routes); `routing/stored-result.ts` (rows → engine result); `edit/engine/edit-analyzer.ts` (ALG-06); `edit/engine/quantity-limit.ts` (ALG-07); `explanation/edit-reasons.ts`.
- **Changed:** `plan.service.ts` and `plan.repository.ts` save `inputs`.
- **Tests alone:** unit tests only, plus the migration test and "generate stores its inputs". Stored rows → result → rows gives the same plan. The validator still agrees with the old one on broken plans.

### Build 2: reorder, move, reset, limits (P7-T1, T2, T3)

- **Endpoints:** API-13 (`reorder`, `move`, `reset`), API-14. `quantity` is not announced in Swagger until Build 3.
- **Files:** `edit/` module, controller, `edit.service.ts`, `edit.repository.ts` (`plan_edit`, `risk`); `routing/plan-write.ts` (locks, version, status rule, approvals kept); comparison in `plan-view.ts`; `parity/phase-7.ts`; mock fixes.
- **Tests alone:** a plan is generated through API-11, then edited. Approved stops are set by SQL until Build 4.

### Build 3: re-plans (P7-T1, T3, T5)

- **Endpoint:** API-13 `quantity`.
- **Files:** `allocation.ts`, `objective.ts`, `insertion-local-search-planner.ts`, `routing-types.ts` (`fixedL`, second try, first key); validator; `plan.service.ts` (`replan(plan, constraints)` for both cases, including without a rejected station); `plan-queue.ts` (limits); `planning-input.repository.ts` (carry-over).
- **Tests alone:** quantity through the API; the rejection re-plan at service level.
- **Stop condition:** if one number of the existing evaluation changes, stop and report.

### Build 4: decisions, history, end of phase (P7-T5, T6, T7)

- **Endpoints:** API-15, API-16, API-17, API-18.
- **Files:** `decision/` module, controller, `decision.service.ts`, `decision-log.repository.ts` (append, list, get only), `decision/snapshots.ts`; `resource.service.ts` (`closeDay`); parity 409 cases; the three flow tests; documents.
- **History details:** dates are Tunis days, both ends included; order = newest first, then the plan entry, the station and the entry ID, so pages never overlap; `%` and `_` in the search are plain characters; a `user` or entry ID that is not a UUID gives an empty list or 404, never 500.

**Split in two chats (decided on 27 Dec 2026, Entry 129):**

- **Build 4a: API-15 and API-16 with the decision log.** Snapshots, append-only log repository, decision service, controller, mock, 409 cases of the parity table, UC-07 flow. One correction of Build 3: `replan` also lists the approved deliveries that the new plan no longer serves (`no_longer_served`).
- **Build 4b: API-17 and API-18, the UC-08 flow and the end of the phase** (NFR-19 for a rejection and NFR-20 measured, documents, phase review).

## 4. Tests

**Decision table, API-15 and API-16** (R = rule; – = any)

| | R1 | R2 | R3 | R4 | R5 | R6 | R7 | R8 | R9 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Current plan, right version | no | yes | yes | yes | yes | yes | yes | yes | yes |
| Plan decided | – | yes | no | no | no | no | no | no | no |
| Pending stop (the one named, or any for API-16) | – | – | no | yes | yes | yes | yes | yes | yes |
| Request | – | – | – | approve | approve | reject | reject | approve all | approve all / reject all |
| RISK-01 | – | – | – | this tanker | not this tanker | – | – | any | none / – |
| Re-plan possible | – | – | – | – | – | yes | no | – | – |
| **Result** | 409 API-03 | 409 VAL-04 | 409 VAL-04 | 409 PLAN-04 | approved, 1 entry | new plan, 1 entry | 422 PLAN-03 | 409 PLAN-04 | decided, n + 1 entries |

Every refusal also checks that no table changed. RISK-02 to 07 never block and are logged (FR-67).

| Subject | Tests |
| --- | --- |
| **SM-01** | Every arrow of Figure 24: generate; draft ↔ edited; quantity edit from draft and from edited; first decision from both; last decision; approve all and reject all from draft, edited and partly decided. Refused: any write on a decided plan; generate on partly decided |
| **SM-02** | pending → approved, rejected; approved → pending when only the tanker, only the litres or only the arrival (1 min) changes; approved kept when none does; approved or rejected decided again → 409 |
| **Severities** | 0, 1, 60, 61, 180, 181 min; 0, 9.9, 9.94, 9.95, 10, 25, 25.04, 25.1%; overload by 0 and 1 L; load that fits in total but not in compartments; arrival exactly at the stockout, at opening and at closing, then 1 min outside |
| **TC-AI-04** | SC-05: one edit per risk type plus edits without risk: precision and recall 100%. TC-AI-04b: every number and name of each sentence is in the data |
| **Validator** | Each risk removed, and each false risk added, is caught; each arithmetic value changed by 1 is caught; every rule an edit cannot break is caught |
| **Edits** | Edit and its opposite give the optimal numbers; first trip changes the second; second trip at 22:00 and 22:01; emptied first and second trip; position 0, 1, n, n + 1, n + 2; other warehouse; same place |
| **ALG-07** | Tanker, tank and warehouse each binding; ties in the order tanker, tank, warehouse; the two SDD examples; maximum and maximum + 1 L by direct API call; already overloaded tanker → 0; unknown tank level (unit test) |
| **Quantities** | 7,001 L; 0 for one fuel, for all; two fixed fuels, then reset, reorder, rejection, new plan; every stop of SC-01 to SC-04 at its maximum; each ERR-PLAN-03 cause |
| **Rejections** | Three in a row never bring a station back; freed space serves an unserved station (TC-FR-82); last one closes the day; not carried over to the next day |
| **Two real connections** | Same version sent twice, for each kind of write: one 200, one 409. Edit during a generation; approval during a move; resources saved against the last approval, 50 times (SDD 8.3); the two QA-P6-05 races; second job of one user → 429 |
| **Log** | UPDATE, DELETE and TRUNCATE refused as `venzini_app` and as owner; no such route for any role (TC-SEC-07); a trigger makes the insert fail: every table unchanged, ERR-SYS-04, also at the last of 6 entries (TC-REL-02); an entry stays readable after its station, driver and user are renamed; no approved stop without its entry |
| **Role matrix** | API-13 to 16: manager only; API-17, 18: all three roles; none without a session |
| **Mock parity** | Table `phase-7.ts`, same status, code and field on both sides, 409 included |
| **Flows** | UC-06: generate, move with overload, approval blocked, move back, quantity, reset. UC-07: approve, reject, approve all, resources locked, trips listed. UC-08: the three roles search, filter and open an entry |
| **Speed** | NFR-01, NFR-19 for a rejection, NFR-20 for API-17 (200 ms, with 10,000 entries) |

## 5. Where the documents, the mock and the code disagree

| # | Subject | Disagreement | Proposed |
| --- | --- | --- | --- |
| 1 | Editing a partly decided plan | SM-01 draws no edit there, and SDD 5.8 refuses what is not drawn. FR-55, FR-81 and API-13 refuse only a decided plan; the mock allows it | Allow (**Q1**) |
| 2 | Approved stop changed by an edit | The mock keeps it approved. FR-71 and SM-02 do not allow that | Back to pending; fix the mock |
| 3 | RISK-01 on another tanker | BR-21 and the note of Figure 24 block every approval. FR-77, API-15, SEQ-05, SM-02 and the mock block that tanker only | That tanker, both its trips (**Q3**) |
| 4 | Overload on one trip | The mock looks at the trip, FR-77 at the tanker | The tanker; fix the mock |
| 5 | Locks of an edit | SEQ-03: row lock only | Day lock too (point h) |
| 6 | Re-plan inside the transaction (SEQ-05) | P6-T5 calculates outside | Outside |
| 7 | Resources of a re-plan | The mock keeps the old version. FR-59 and FR-82 say "all planning inputs" | The newest |
| 8 | Fixed litres after a rejection | The mock's scripted re-plan drops them; SRS and SDD are silent | Kept |
| 9 | Several quantity edits | The mock lists only the last one in the log | All still in force |
| 10 | `was_edited` after a quantity edit | Mock: false. AI-07: overrides are logged | True |
| 11 | Second trip after an edit | No risk type for 22:00 | Refuse (**Q2**) |
| 12 | FR-59 "respects BR-04 to BR-08" | BR-05 cannot hold if the manager lowers the litres | Not checked for fixed fuels |
| 13 | Version after a re-plan | API-15 example: 1. Quantity edit: "version + 1" (API-13), in the mock too | As written: 1, and + 1 |
| 14 | No-change drop | API-13: version + 1. FR-55 and the mock: no change | No change |
| 15 | First edit | The mock keeps the stop and route IDs | New IDs; Phase 8 must select by station |
| 16 | Decided with no pending stop | API-16 says ERR-VAL-04, whose text says "already decided", wrong for an empty plan | Second text |
| 17 | API-14 for a fuel not at the stop | Mock: 200 "unknown" | 404 ERR-API-01 on both sides |
| 18 | Stockout time of RISK-02 | SDD: the station's. The sentence names one fuel | The first delivered fuel to run out (as the mock) |
| 19 | `correlation_id` | SDD: uuid. Database: text up to 100 characters (P2) | Unchanged |

Approved points go to `sdd-deviations.md` with the build that makes them.

## 6. Risks

1. **Many approvals return to pending.** A re-plan may move trips that have nothing to do with the rejected station. D-23 accepts it; the test reports how many on SC-01 to SC-04. If too many, starting the search from the current routes would help, as a separate decision.
2. **Wrong ERR-PLAN-03** because the engine is a heuristic (point c): measured, with a fallback ready.
3. **Engine change:** the first key and `fixedL` touch code already evaluated. Protected by the "same numbers" rule.
4. **Size of `plan.inputs`:** a few KB with the seed, about 100 to 200 KB estimated for 100 stations. To measure in Build 1.
5. **Connection lost during a commit:** the answer can be ERR-SYS-04 although the decision was saved. A second try then gets 409, never a double decision.
6. **Build 4 is the largest;** the split above is ready.
7. **Past days:** a draft of a past day can still be approved or rejected as a whole, but a re-plan is refused by the day range of P6-T5 (422 ERR-PLAN-03 with the days, since Entry 131).

## 7. Questions (all answered "yes" on 26 Dec 2026)

1. **Can the manager still edit once some deliveries are decided?** *Recommended: yes.* An approved delivery changed by the edit returns to pending. Refusing would block "Adjust" and every quantity edit after the first rejection.
2. **A second trip that would return after 22:00: refuse the edit?** *Recommended: yes, with a clear text.* The other way is a new risk type, which neither document has.
3. **When one tanker is overloaded, can deliveries of other tankers be approved?** *Recommended: yes,* as API-15 and FR-77 say. "Approve all" stays blocked.
4. **After a reset, do the manager's fixed litres stay?** *Recommended: yes* (FR-60: only route edits are removed). "Make a new plan" clears them.
5. **The seeded draft PL-2211 cannot be edited** (it has no inputs). *Recommended: accept it now, and remove it from the seed in Phase 8,* so 3 Nov starts without a plan, as in the mock.
6. **Queue limit: one job per user, 5 waiting, else 429?** *Recommended: yes.* The code exists already (ERR-API-02).
7. **Two new columns on `plan` and the new texts of section 2: agreed?** *Recommended: yes.*
