# Phase 6, last part: plan API, worker, tests

Status: **approved on 25 Dec 2026** (prompt log, Entry 119), with the five recommendations of section 1 and the split 3a, 3b, 4. **Builds 3a and 3b are built**; 4 is not started.

## 0. Decisions (Entry 119)

These win over anything below that says otherwise.

1. **Generating again when the plan is partly decided:** refused with 409 ERR-VAL-04 (second text, variant `partly_decided`). No approval is touched. The "Make a new plan" button is hidden in that case.
2. **Later delivery days:** allowed, from the first forecast day up to the last of the 7 forecast days. Any other day is refused with a validation error.
   - For the routing, hours to stockout are counted from the start of the **delivery day**. A tank already empty by then is already a stockout.
   - The hours shown stay the ones of API-09.
   - Known limit: v1 never adds a delivery to a tank level, so a later plan can refill the same stations.
3. **`plan.notes` has a strict Zod schema in contracts** (`PlanNotes`), checked when written and when read. It stores codes and values; the sentences are made when the plan is read. Unknown keys are refused.
4. **As recommended:** the three extra contract fields (`data_unavailable`, `warehouse_fallbacks`, `partly_served`), the carry-over rule (point a), no driver warning (point d), one new worker per plan (section 4).

**Built in 3a, for Build 3b to use:**

- Sentences: `stopReason` and `dataUnavailableReason` in `apps/api/src/explanation/risk-reasons.ts`; `unservedReason`, `warehouseFallbackReason` and `costNote` in `plan-reasons.ts`. API-09 already uses `dataUnavailableReason`.
- `plan.notes` holds `{}` for plans made before the migration; `PlanNotes.parse` reads it as empty lists. `route.segments` is `[]` for them.
- The litres of the engine's `capacity` reason are those of the whole delivery, and its `window` reason also covers a delivery that would make another stop late. The two texts are worded to stay true in both cases, so they differ from the old mock texts.

**Left for 3b on purpose:**

- The day range of decision 2 in the mock, together with the parity table (`packages/sample-data/src/parity/phase-6.ts`), so both sides change in one step. Until then the mock answers a day without resources with ERR-PLAN-02.
- The error filter accepting the second text of ERR-VAL-04, and the words of ERR-PLAN-01 for each missing resource.

| Tracker | Our number | Content | Build |
| --- | --- | --- | --- |
| T5, plan API | P6-T5 | API-11, API-12, API-P2, inputs, saving, reasons, contract | 3a and 3b |
| T6, worker and time limit | P6-T6 | Worker thread, time limit, crash, shutdown, Docker | 4 |
| T7, tests | P6-T7 | Remaining tests: performance, UC-05 flow, reliability | 4 (each build also brings its own tests) |

## 1. Questions, the important ones first (answered in section 0)

1. **New plan when some actions are already decided: refuse it?** Recommended: yes, 409, and no approval is touched (point b).
2. **One small migration (3 columns): OK?** Recommended: yes. Without it, five things the plan must show cannot be read back later (section 5).
3. **Plan for a day later than the first forecast day.** Tank levels are only known now, and v1 never adds a delivery to a tank level. A plan for 04 Nov made after deciding 03 Nov would therefore refill the same stations again. The SDD has no rule. Recommended: allow it, count the hours to stockout from the right day, and record it as a known limit. The alternative is to accept only the first forecast day (03 Nov in the seed).
4. **Three contract fields you did not list: OK?** `data_unavailable` (point e), `warehouse_fallbacks` (FR-34 asks for the reason when another warehouse serves a station) and `partly_served` (FR-33: requested and delivered litres). Recommended: yes.
5. **Hide the "Make a new plan" button when the plan is partly decided?** It would only give the error of question 1. Recommended: yes, one condition in the planner page.

## 2. Decisions a to f

**a. Carry-over: your preference.** The current plan of the day before, only if it is `decided`; otherwise none, and we never look further back.
- Why: a draft was never carried out (BR-01: nothing is final without approval). FR-25, FR-38 and Equation 16 say "left unserved the previous day".
- A station is carried over when it is in that plan's `unserved` list and has no stop in the plan. A station that received one of its two fuels was visited, so it is not carried over.
- A rejected station is not carried over: TPL-UNS-02 does not promise it, unlike TPL-UNS-01. Phase 7 can confirm this.

**b. Generating again.**

| Current plan | Result | Source |
| --- | --- | --- |
| None | New draft | SM-01 |
| Draft | New draft; the old plan stays stored, `is_current = false` | API-11, SM-01 |
| Edited | Same. The edited plan and its edits stay stored | API-11 (only a decided day is refused) |
| Partly decided | **Refused, 409 ERR-VAL-04** with a true text: "Some deliveries for {day} are already decided, so a new plan can't be generated." | SM-01 draws no "generate" from this state; SDD 5.8: a transition not drawn is refused |
| Decided | 409 ERR-VAL-04, usual text | API-11, BR-30 |

- SDD 5.10.3 supports the refusal: after a resource change, the plan "is decided on the version it was built from".
- The other way is to keep each approval whose station, litres, tanker and arrival are unchanged (D-23). The SDD describes that for the re-plan after a rejection, which is Phase 7. It would also have to keep rejected stations out.

**c. Two generations at the same moment.** One queue, first come, first served, for the whole job (read, calculate, save), not only the calculation (SDD 5.10.3: "requests queue").
- The second request reads its inputs when its turn comes, so it uses the newest resources. Both get 201; the second plan becomes the current one.
- At its start, a job notes the current plan's ID and version. Under the lock it checks them again. If they changed (an edit, in Phase 7), it stops with 409 ERR-API-03, so no edit is lost silently (NFR-26).

**d. Driver on an open trip: no warning.** The SRS and SDD define this warning only for a tanker, when resources are saved (FR-07, WARN-RES-01). The dispatcher decides who is available. Recorded in the deviations as a known limit.

**e. `fallback_forecast` and missing tank levels.**
- `fallback_forecast` lists each delivered fuel whose forecast comes from similar stations, with its confidence (FR-83, SDD traceability table). This is what the mock does: ST020, Petrol 95, 60%.
- A tank without a level has no risk and no quantity, so it is never planned and never guessed (FR-14, ERR-DATA-01). It cannot go in `unserved`, which needs a risk level. The new list `data_unavailable` names the station and what is missing, in the words of API-09. The station's other tank is still planned.

**f. How the worker is loaded.** I tried this with a throwaway script outside the project, on Node 26.13:

| Where | Result |
| --- | --- |
| Compiled files (development and Docker both run `dist`) | Works; ready in 0.34 to 0.44 s |
| TypeScript files with plain Node | Fails |
| TypeScript files through `tsx` (already a dev dependency) | Works; 0.5 to 1.2 s |

- The app always starts the compiled worker file next to its own code. The path is an injected value. Only the test support replaces it, with a small file that loads `tsx`. Nothing in `src` knows about tests, `tsx` or the sample data.
- The built Docker image itself has not been tried yet; that is part of Build 4.

## 3. How a generation runs

1. Check role, CSRF, rate limit (6 per minute) and body. Refuse at once if the day is decided or partly decided.
2. Wait for the turn.
3. Read the inputs in one short read-only transaction (`REPEATABLE READ`): latest resource version, stations, tanks, tankers, drivers, prices, distances, yesterday's plan, current plan. It then closes.
4. No resources: 422 ERR-PLAN-02.
5. Get the forecasts (stored ones are reused), then the ranking (ALG-03).
6. Run the engine. A missing critical resource: 422 ERR-PLAN-01, naming it.
7. Run the PlanValidator on the main thread, not in the worker. A broken rule: 500 ERR-SYS-02, logged as fatal, nothing stored.
8. Open the write transaction: take the day lock, check again (day not decided, same current plan), set the old plan to `is_current = false`, insert the new one.
9. Answer 201 with the stored plan, read back. If newer resources were saved meanwhile, the plan keeps its version and shows `resources_changed: true`.
10. Write the planning log line (OBS-L5): plan, day, versions, runtime, routes, unserved count, validator result, time limited.

`resources_changed` is calculated on each read. It is true only for the current, undecided plan.

**Numbers.** Stored: km with 2 decimals, cost with 3. Shown: cost with 2 decimals, and the shown total is the sum of the shown route costs (AC-16). Hours to stockout are rounded down to 0.1 h, as in API-09.

## 4. Worker (Build 4)

- **One new worker per generation, one at a time.** A crash or a stuck calculation then never affects the next one. It costs about 0.4 s per plan.
- **Clock:** in the worker's entry file, outside the engine. It answers `shouldStop()` after `ROUTING_TIME_LIMIT_MS` (8,000 by default, 25,000 for NFR-24). The best plan so far is kept and `time_limited` is stored.
- **Crash:** 500 ERR-SYS-01 (general text), error logged, nothing stored, the next request runs.
- **No answer:** the main thread stops the worker 5 s after the time limit; same error. A worker stuck in an endless loop was stopped in under 5 ms in my trial.
- **Shutdown:** waiting requests are refused, the running worker is stopped, then the app closes.
- **New settings:** `ROUTING_SEED`, `ROUTING_MAX_EVALS`, `ROUTING_TIME_LIMIT_MS` (SDD 5.11.2), in the config, `.env.example` and `docker-compose.yml`.

## 5. Migration: one, only additions

| Column | Why it must be stored |
| --- | --- |
| `route.segments` (json) | The km and minutes of each leg. Recalculated later, they could differ from the stored totals if a station moves |
| `stop.wait_min` (whole number, 0 or more) | The wait at each stop |
| `plan.notes` (json) | `fallback_forecast`, `data_unavailable`, `warehouse_fallbacks`, `partly_served`, tankers without a driver, what is missing for the cost |

- All three have default values, so existing rows stay valid. The triggers and rights do not change.
- The seed fills them too, so its pinned hash changes, with the reason in the commit.

## 6. Contract and sentences

**New fields of PlanView:** `stop.wait_min`, `unpaired_tankers`, `cost_note` (the ERR-DATA-03 sentence, or null), `data_unavailable`, `warehouse_fallbacks`, `partly_served`. The mock and the fixtures get the same fields. Showing them on the screens is Phase 8.

**Reason of each stop (FR-27):** the station's most urgent fuel, with the H, H1, H0, HE, M or L sentence and whole hours rounded down. If a detail is missing, a new general sentence gives only the risk level and the time to stockout.

**Reason of each unserved fuel (FR-38):** one fixed text for each of the engine's 7 codes. The API sends the reason part, as the mock does; the web already puts it into TPL-UNS-01. Sending the full sentence would print it twice.

**Side effect:** the sentence catalogue becomes `tpl-1.4.0`. Its version is part of the forecast key, so stored forecasts are made once more.

## 7. Files

Dependencies: Routing uses Data, Forecast, Risk, Resources, Cost and Explanation. None of them uses Routing, so there is no cycle. `PlanStatusRepository` in Risk stays as it is.

| Place | Files |
| --- | --- |
| `packages/contracts/src` | Change `plans.ts`, `templates.ts`, `errors.ts` (second text of ERR-VAL-04) |
| `packages/sample-data` | Change `planning.ts`, `dataset/build.ts`, `dataset/types.ts`, fixtures (generated); new `parity/phase-6.ts` |
| `apps/web/src` | Change the plan mock (refuse partly decided) and one condition in `PlannerPage.tsx` |
| `apps/api/prisma` | `schema.prisma`, one migration |
| `apps/api/src/explanation` | Change `risk-reasons.ts`; new `plan-reasons.ts` |
| `apps/api/src/forecast` | `latestForecasts` also gives confidence, baseline and forecast ID |
| `apps/api/src/data`, `resources` | The reads accept a transaction |
| `apps/api/src/core` | The error filter accepts the second text; Build 4: 3 settings |
| `apps/api/src/routing` | New `plans.controller.ts`, `plan.service.ts`, `planning-input.repository.ts`, `planning-problem.ts` (pure), `plan.repository.ts`, `plan-view.ts` (pure), `plan-queue.ts`; change `routing.module.ts` |
| `apps/api/src/routing/worker` (Build 4) | New `planner.worker.ts` (entry, clock) and `worker-planner.ts` (start, stop, limits) |
| `apps/api/src/app.module.ts` | Add RoutingModule, which is not loaded by the app today |

The engine files do not change.

## 8. Builds

I suggest three steps instead of two, with a stop after each:

- **Build 3a (P6-T5):** contract, sentences, migration, seed, fixtures, mock. It touches the web app and the pinned hash, so it is safer alone, with the full e2e run.
- **Build 3b (P6-T5):** inputs, queue, saving, the 3 endpoints and their tests. The engine still runs on the main thread, stopped by its evaluation budget.
- **Build 4 (P6-T6, P6-T7):** worker, time limit, crash, shutdown, Docker, performance and the last tests.

## 9. Tests

| Subject | Tests |
| --- | --- |
| Error codes | ERR-PLAN-01 (each missing resource), ERR-PLAN-02, ERR-VAL-04 (both texts), ERR-SYS-02 (a planner that breaks a rule: nothing stored, fatal log), ERR-API-01, ERR-API-02 (7th request), ERR-API-03, ERR-VAL-01 and 02 |
| Roles | The 3 routes in the TC-SEC-01 matrix, all roles, CSRF, strict answers |
| Lock and races, two real connections | Day decided during the calculation: 409, nothing stored. Resources saved during it: 201 and `resources_changed: true`. No lock held while calculating. Two generations: one current plan. Current plan changed: ERR-API-03 |
| States | SM-01: none, draft and edited give a new draft; partly decided and decided are refused with every approval intact. SM-02: every new action starts as pending; the other transitions are Phase 7 |
| Saving | A failure in the middle of the write leaves the old plan current (TC-REL-02). Same inputs, same plan except IDs (TC-REL-01) |
| Requirements through the API | TC-FR-12, 25, 27, TC-FR-35 to 39, 40, 42, 78. TC-FR-38 includes the next day with a carried-over station |
| Explanations | TC-AI-04c becomes a real test: 0 stops and 0 unserved fuels without a reason |
| Mock parity | A Phase 6 table for the 3 endpoints, run on both sides |
| UC-05 flow | Save resources, generate, read by day and by ID, change resources, see the flag, generate again; and its exceptions |
| Worker | Same plan as without a worker; time limit reached; crash; no answer; shutdown; health check answers while a plan is calculated |
| Docker | Build the image, generate a plan in the running stack, stop it cleanly |
| Speed | NFR-19: 20 generations, each within 10 s. NFR-02: plan load, 50 times, API part within 300 ms. NFR-24: 100 stations within 30 s |

The speed figures are measured locally, like the other `perf` scripts; CI computers are too uneven for a strict limit.

## 10. Backlog

**Closed by this work:** lock only while writing (P4-T3); `resources_changed` (P4-T6); a reason for every stop and TC-AI-04c (P5-T7); the three contract fields (P6-T2); driver on an open trip (P6-T2, decided: no warning); carry-over (P6-T1).

**Stays open:**
- 11 SonarCloud style remarks: for the Phase 6 review, as written there.
- Ranks from 0 in the test kit: changing them would change the TC-AI-03b instances.
- Order larger than any tanker (Phase 9): needs real data.
- Distances with 1 decimal, and a 9th route color (Phase 8): screen work.
- Purge of old forecasts and drafts: not part of this work.

**Added:** show the new fields on the screens (Phase 8); proxy waiting time for queued plans (Phase 8); why a fuel was only partly delivered, stock or tanker size (the engine does not say); question 3 if you accept the known limit.

## 11. Where the sources disagree

| Subject | Disagreement | Proposal |
| --- | --- | --- |
| Day lock | SEQ-02 takes it before reading and calculating; the backlog and 5.10.2 (transaction under 0.5 s) do not allow that | Lock only to write |
| Resources saved meanwhile | 5.10.3: the plan and the save run one after the other | Plan keeps its version, flag shown (your point 3) |
| Partly decided | SM-01: no "generate". API-11 refuses only a decided day. The mock makes a new plan and loses the approvals | Refuse; fix the mock |
| Edited | The text of SM-01 speaks of regenerating a draft; no arrow from "Edited". API-11 allows it | Allow; nothing is deleted |
| Missing stock | SRS: "no {fuel} stock at {warehouse}". SEQ-02: "any stock". Mock: "no fuel stock" | Name fuel and warehouse when it is one; otherwise "no fuel stock at any warehouse" |
| Unserved reason | SRS: full sentence. SDD example and mock: only the reason | Only the reason |
| Hours | The mock rounds to the nearest hour; the API rounds down | Round down |
| Cost | SEQ-02 calculates it after the engine; ours is inside, because Equation 23 needs it | Keep |
| PlanView | The SDD example has no `trip_no`; contract and mock have it | Keep |
| "Manual planning" pairs | Still in SEQ-02; removed from the final SRS | Ignore |
| Worker | SDD: pool of 1 worker. Ours: one new worker per plan, one at a time | Record as a deviation |

## 12. Risks

1. **The seed's draft PL-2211 was made by the sample-data generator, not by this engine.** The first real generation for 03 Nov will give different routes. This is expected.
2. **Waiting in the queue.** Six plans at the 8 s limit are about 50 s. The proxy planned for Phase 8 must allow it. Today a plan takes about 0.2 s of calculation.
3. **The time limit can break repeatability** (NFR-13): a slower computer stops earlier. Only when the limit is reached, and the plan says so (`time_limited`).
4. **Worker code is not counted by the coverage tool.** Its entry file stays a few lines long; the rest is tested normally.
5. **Memory:** the API container has 512 MB. I will measure it with the worker before setting a limit for it.
6. **A plan with no stops** (nobody needs fuel) has no action to decide, so its day never locks. To settle in Phase 7.
