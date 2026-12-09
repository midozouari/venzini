# Code quality – Phase 4

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| tidy | 4 | 09 Dec 2026 | e2e9168 |

| Metric | Value |
| ------ | ----- |
| Highest complexity | 7: `nextTrip` and `checkTimes` (`apps/api/src/resources/trip.rules.ts`) and the transaction callback in `ResourceService.writeVersion`. The two MVP mock handlers in `apps/web/src/mocks/handlers/resources.ts` are both at 17 under their existing `MVP baseline P2-T8` exceptions (2 exceptions, see CQ-P4-01) |
| Duplication % | 0.69% (23 of 3,327 lines, 2 clones) on the phase's source: `apps/api/src/resources`, `core/prisma/day-lock.ts`, `core/validation`, `data/dates.ts`, `testing/sm-03.ts`, mock `handlers/resources.ts` and `util.ts`, contracts `common.ts` and `resources.ts`, `sample-data/src/parity`. The phase's API and mock tests: 0.44% (15 of 3,421 lines, 2 clones) |
| Findings | 5 |

Scope: `git diff 4e04d06...e2e9168` (47 files). `pnpm lint` is clean. Generated files and `docs/prompt_log.md`
were not reviewed for style.

## Findings

### CQ-P4-01 – Both mock resource handlers became more complex, but their baseline labels did not change

- **Severity:** Medium
- **Where:** `apps/web/src/mocks/handlers/resources.ts:104` (API-07 PUT) and `apps/web/src/mocks/handlers/resources.ts:210` (API-08 PATCH)
- **Evidence:** the labels still say `// eslint-disable-next-line complexity -- MVP baseline P2-T8 (14)` and
  `... MVP baseline P2-T8 (16)`. Running `npx eslint … --no-inline-config` now reports
  `Async arrow function has a complexity of 17` for both (lines 105 and 211). The phase added three duplicate
  checks to the PUT (`if (repeated(seen, \`T|${t.tanker_id}\`)) return rowError(…)` at lines 126, 134 and 143,
  plus the stock branch at line 142). It also added the undecided-route branch to the PATCH
  (`if (!trip) { const day = undecidedRouteDay(…); return day ? … : … }`, lines 216–219).
- **Why it matters:** the STQA gate is complexity ≤ 10 (`docs/stqa-plan.md`). The baseline exceptions were
  allowed for MVP code as it was, not as room to keep adding branches. Because the labels are out of date, they
  hide the growth, and the next review compares against the wrong numbers. CQ-P2-01 / QA-P2-01 raised the same
  concern in Phase 2.
- **Suggested fix:** move the new checks into helpers, the same way `resource-save.rules.ts` splits them
  (`checkList`, `checkRows`). For example, use one `checkSaveRows(next, body)` that returns the first error,
  and a `checkTripTimes(departure, ret)` like the API's `checkTimes`. This should bring both handlers back to or
  below their recorded baseline. At minimum, update the `(14)` and `(16)` labels to the real values.

### CQ-P4-02 – Comments that no longer match the code or the line width

- **Severity:** Low
- **Where:** `apps/api/src/resources/resources.module.ts:15`; `apps/api/src/resources/resource.service.ts:40`, `:54`
- **Evidence:** the module's task list says
  `Phase 4: P4-T1 API-06 read; P4-T2 API-07 save; P4-T3 the day lock; P4-T4 API-08 trip times.`, but the
  module also serves API-P3 (P4-T5, `TripsController.list`), as its own first sentence says. In
  `resource.service.ts`, later task notes were appended to the JSDoc lines without re-wrapping them. Line 40
  (`P4-T1: API-06 read; P4-T2: API-07 save; P4-T3: the day lock and BR-30 (409 ERR-VAL-04). Availability and stock come from …`)
  and line 54 (`… and the day not decided (BR-30, 409 ERR-VAL-04); then a full new version (latest + 1) is written in one transaction (NFR-26). Rows left out`)
  are both far past the 100-column `printWidth`. Prettier does not re-wrap comments.
- **Why it matters:** these comments are the main map of the module (SDD 5.2 MOD-RES). A task list with an
  entry missing, and lines that need horizontal scrolling, make the file harder to read.
- **Suggested fix:** add `P4-T5 API-P3 trips list` to the module comment and re-wrap the two JSDoc blocks to
  100 columns.

### CQ-P4-03 – `DayQuery` is used as a path-parameter schema and duplicates `PlanDayQuery`

- **Severity:** Low
- **Where:** `packages/contracts/src/resources.ts:106`; `apps/api/src/resources/resources.controller.ts:40`, `:63`
- **Evidence:** `export const DayQuery = z.object({ day: LocalDate });` is now used only as
  `@Param(new ZodValidationPipe(DayQuery)) params` (the `:day` path segment of API-06 and API-07) and as the
  base of `TripsQuery`. The mock stopped importing it in this phase. `packages/contracts/src/plans.ts:156`
  declares the same schema again: `export const PlanDayQuery = z.object({ day: LocalDate });`.
- **Why it matters:** a schema named `…Query` that validates a path parameter is misleading. Two identical
  schemas with different names can drift apart. The repo already has `ZodBody` and `ZodQuery`, so the
  `ZodValidationPipe` call written out for params is a third way of doing the same thing.
- **Suggested fix:** keep one `DaySchema` / `DayParam` in `common.ts` and reuse it for the path and for
  `TripsQuery` / `PlanDayQuery`. Optionally add a `ZodParam(schema)` decorator next to `ZodQuery`.

### CQ-P4-04 – The `TripRecord` test builder is copied in two spec files

- **Severity:** Low
- **Where:** `apps/api/src/resources/trip.rules.spec.ts:29` and `apps/api/src/resources/trip.service.spec.ts:31`
- **Evidence:** `function trip(over: Partial<TripRecord> = {})` and `function record(over: Partial<TripRecord> = {})`
  build the same record field by field: `route_id: 'R-09', plan_id: 'PL-2204', … driver_name: 'Sami B.', …`.
  jscpd reports this as a 13-line clone. A second, smaller clone exists between
  `resource-save.rules.spec.ts:261–270` and `resource.service.spec.ts:226–235`. The phase already added a
  shared test module for trips, `apps/api/src/testing/sm-03.ts`.
- **Why it matters:** if a field is added to `TripRecord`, both builders have to change, and the two copies
  can drift apart (CQ-P2-07 found the same pattern in Phase 2). This is small: overall duplication is well
  under the 3% gate.
- **Suggested fix:** export a single `tripRecord(over)` from `src/testing/` (next to `sm-03.ts`) and use it in
  both specs.

### CQ-P4-05 – `handlers/util.ts` is now only a re-export

- **Severity:** Low
- **Where:** `apps/web/src/mocks/handlers/util.ts:2`
- **Evidence:** the whole file is now `export { displayDay } from '@venzini/contracts';`, with a comment saying
  it moved in P4-T3. It has three importers: `mocks/dev.ts:6`, `handlers/plans.ts:34` and
  `handlers/resources.ts:18`. `resources.ts` already imports other names from `@venzini/contracts` a few lines
  above.
- **Why it matters:** this module exists only to redirect the import, so readers have to follow an extra step
  to find where `displayDay` comes from.
- **Suggested fix:** import `displayDay` from `@venzini/contracts` in the three files and delete `util.ts`.

## Checked and found fine

- **Structure and names:** the new `apps/api/src/resources/` module follows the existing `admin/` pattern
  (`*.controller.ts`, `*.service.ts`, `*.repository.ts`, `*.module.ts`). It is `ResourcesModule` (MOD-RES), it
  reads master data only through `DataModule`, and it reads routes with plain SQL instead of importing a routing
  module (the comments cite SDD 5.4). The test-only `sm-03.ts` is in `src/testing/`, which
  `tsconfig.build.json` excludes from the build.
- **Separating rules from I/O:** `resource-save.rules.ts` and `trip.rules.ts` are pure functions (no Nest, no
  Prisma). Services are thin orchestration: `TripService.update` is 14 lines and `ResourceService.save` is 6.
  Every function in the API code is at 7 or below.
- **`core/prisma/day-lock.ts`:** small, well documented, and in `core` so later modules (planning, decision)
  can share it without importing each other.
- **Dead code:** every new export is used. `STOCK_MAX_L` is used in the contract and its test,
  `CANCEL_REASON_MAX` in the contract, `isDayLocked` by `ResourceRepository.isLocked`, the `SM03_*` exports by
  both specs, and `PARITY_STATUSES`, `outcomeOf` and `expectedOf` by the parity tests. The phase adds no new
  dependencies. The `./parity` subpath is used by both runners.
- **Duplication between the mock and the API:** the mock reimplements the save rules on purpose (SDD 7.1:
  the mock returns scripted outcomes). The new parity table (`packages/sample-data/src/parity/phase-4.ts`) is
  a good answer to drift: one list of cases, two runners, and a guard test that every status has a case.
- **`LocalDate` / `toDbDate`:** the calendar-day check now lives once in the contract (`isCalendarDay`), and
  `toDbDate` reuses it instead of keeping its own copy. This removes duplication.
- **`ZodBody` / `ApiZodQuery`:** small backward-compatible extensions (optional `examples`; `required` derived
  from the schema), so validation and Swagger still use the same schema.
- **Raw SQL in `TripRepository`:** one shared `SELECT_TRIP` fragment for the row lock and the list, with every
  value parameterised through `Prisma.sql`. The page order `length(route_id), route_id` matches the mock's sort.
- **Banned APIs and the tokens-only rule:** the phase has no frontend component changes and no
  `dangerouslySetInnerHTML`. `pnpm lint` passes.
- **Complexity exceptions:** the phase adds no new `eslint-disable`. The diff touches 2 existing
  `MVP baseline P2-T8` exceptions (see CQ-P4-01).
