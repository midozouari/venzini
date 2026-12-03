# Code quality – Phase 2

| Agent | Phase | Date        | Commit reviewed |
| ----- | ----- | ----------- | --------------- |
| tidy  | 2     | 03 Dec 2026 | 342c795         |

| Metric             | Value                                                                                                                                                                                                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Highest complexity | **33**, `buildDataset` (`packages/sample-data/src/dataset/build.ts:113`), hidden by an inline exception (see CQ-P2-01). Highest phase function without an exception: **10**, `calendarDay` (`packages/sample-data/src/dataset/calendar.ts:48`).                                                                        |
| Duplication %      | **0.00%** (0 clones; 58 files, 5,785 lines) on the phase source: `apps/api/src`, `apps/api/prisma/*.ts`, `apps/api/scripts`, `packages/sample-data/src/dataset`, `packages/contracts/src/providers.ts`, `validation.ts`. Phase API tests (`apps/api/test`): **2.18%** (61 lines, 4 clones). Whole `apps` + `packages`: 0.90%. |
| Findings           | **8** (1 High, 1 Medium, 6 Low)                                                                                                                                                                                                                                                                                          |

Measured with `pnpm dup <paths>` (jscpd, `.jscpd.json`) and
`npx eslint <paths> --rule '{"complexity":["warn",0]}'`, then again with `--no-inline-config` to see the
functions that carry an `eslint-disable-next-line complexity` comment. `pnpm lint` passes.
The repo has 42 `MVP baseline P2-T8 (N)` exceptions in code: 38 are on MVP functions (expected) and 4 are
on new Phase 2 functions (CQ-P2-01).

## Findings

### CQ-P2-01 – New Phase 2 functions bypass the complexity gate with "MVP baseline" exceptions

- **Severity:** High
- **Where:** `packages/sample-data/src/dataset/build.ts:112`, `packages/sample-data/src/dataset/history.ts:105`,
  `packages/sample-data/src/dataset/history.ts:199`, `packages/sample-data/src/dataset/scenarios.ts:123`
- **Evidence:** these four files were created in Phase 2 (commits `cda02f2` P2-T5 and `2bbd978` P2-T6). In
  P2-T8 they were given the exception meant for old MVP code:
  - `// eslint-disable-next-line complexity -- MVP baseline P2-T8 (33)` above `export function buildDataset()`;
  - `(17)` on `generateExternalRows`;
  - `(20)` on `generateHistory`;
  - `(13)` on `applyScenario`.

  `npx eslint … --no-inline-config --rule '{"complexity":["warn",10]}'` confirms 33, 17, 20 and 13.
  `buildDataset` is one function of about 650 lines (lines 113–759) that builds all 26 tables: reference
  data, users and sessions, resource versions, forecasts, the demo plan, the past plan, the decision-history
  plans and the sequences.
- **Why it matters:** the STQA gate is "Cyclomatic complexity ≤ 10 per function" (`docs/stqa-plan.md`,
  Gates). `packages/config/eslint.config.js` says the exception is for "MVP functions above it … new code
  never does". The README (line 212) says it is for "the older MVP functions".
  - The label is therefore wrong, and the gate reports green while new code fails it.
  - Because inline disables also hide these functions from the CI run summary
    (`apps/api/scripts/coverage-summary.mjs`), the "highest complexity" metric cannot show them.
  - A 650-line function is also hard to review and change: P2-T6 seeding depends on its row order.
- **Suggested fix:** split `buildDataset` into one builder per table group, each under 10. For example
  `referenceRows`, `userRows`, `resourceRows`, `demoPlanRows`, `pastPlanRows`, `decisionHistoryRows` and
  `sequenceMaxima`, sharing a small ID-counter object. Split `generateHistory` by moving the per-day
  expected-value and missing-reason computations into helpers, and do the same for `generateExternalRows`
  (weather/event rows, MVP forecast week, calendar rows). Turn `applyScenario` into a
  `Record<Scenario, (d) => Dataset>` table. Then remove the four exceptions. If a split is deferred, at
  least relabel them honestly (not "MVP baseline") and list them as known debt.

### CQ-P2-02 – ALG-09 (road network and Floyd–Warshall) exists twice, with different rounding

- **Severity:** Medium
- **Where:** `apps/api/src/data/engine/distance-matrix.ts:41-159` and `packages/sample-data/src/roads.ts:18-170`;
  `packages/sample-data/src/dataset/build.ts:171-184` against `apps/api/src/data/engine/distance-matrix.ts:144-159`
- **Evidence:** `haversineKm`, `roadSpeedKmh`, `roadMinutes`, the Floyd–Warshall set-up and relaxation, and
  `shortestPath` are written twice. The API file says so itself: "The sample-data generator has its own copy
  for the seed; an API test proves both give the same 506 distance_entry rows."
  - The `distance_entry` rows are also built twice, with different guards. The seed uses
    `km: round2(d.km), minutes: Math.max(1, Math.round(d.minutes))`. `toDistanceEntries` uses
    `km: Math.max(0.01, round2(km))`.
  - `round2` is declared again in `build.ts:51`, `road-network.ts:19` and `distance-matrix.ts:38`.
  - jscpd does not flag this because the copies are reshaped (the relaxation is a helper in one and inline
    in the other).
- **Why it matters:** ALG-09 (SDD 5.9.9, Equations 39–42) has two sources of truth. A change to the speed
  rule or rounding must be made in both, and only one API test keeps them aligned. The `0.01 km` guard
  already differs (TBL-25 CHECK `km > 0`).
- **Suggested fix:** keep one implementation. For example, the pure API engine (`apps/api/src/data/engine`)
  could move to a small shared module that both the generator and the API import, or the generator could
  import the engine's `buildDistanceMatrix` / `toDistanceEntries` / `roadMinutes`. Have `build.ts` call the
  same `toDistanceEntries` so the seed and the rebuild round the same way.

### CQ-P2-03 – Weather and event value shapes declared three times, with clashing names

- **Severity:** Low
- **Where:** `packages/contracts/src/providers.ts:13-17,40-48,74` and `packages/sample-data/src/dataset/history.ts:19-28`
  (`packages/sample-data/src/history.ts:16-24` for the MVP)
- **Evidence:** Phase 2 adds `WeatherCondition`, `WeatherValue`, `EventValue`, `WeatherDay` and `LocalEvent` to
  the contracts. In the same phase, `dataset/history.ts` declares its own `Condition`, `WeatherValue` and
  `EventValue` with the same shape.
  - The MVP generator's `WeatherDay` is `{ temp_c, condition }` and its `LocalEvent` is `{ name, impact_pct }`.
  - The contracts' `WeatherDay` is a `date`/`available` union, and its `LocalEvent` has a `date`.
  - `@venzini/sample-data` already depends on `@venzini/contracts` (`packages/sample-data/package.json:26`).
- **Why it matters:** the same name means different shapes in two packages of one repo. The stored
  `external_factor` value shape is defined in two places that can drift apart, even though the adapters
  validate rows with the contracts' `WeatherValue`/`EventValue`.
- **Suggested fix:** in `dataset/history.ts`, import `WeatherCondition`, `WeatherValue` and `EventValue`
  (as types) from `@venzini/contracts` instead of redeclaring them. Leave the MVP `src/history.ts` alone, or
  rename its types (`MvpWeather`, `MvpEvent`) if it is touched later.

### CQ-P2-04 – `StationFilter` is used to filter warehouses, tankers and drivers

- **Severity:** Low
- **Where:** `apps/api/src/data/data.types.ts:71`, `apps/api/src/data/reference-data.repository.ts:117,131,147`
- **Evidence:** `interface StationFilter { status?: Status }` is the parameter type of
  `warehouses(filter: StationFilter = {})`, `tankers(filter: StationFilter = {})` and
  `drivers(filter: StationFilter = {})`.
- **Why it matters:** the name says "station" but the filter is a generic record status (`RecordStatus`).
  Readers of the Phase 4–6 callers will look for a station-specific meaning that does not exist.
- **Suggested fix:** rename it `StatusFilter` (or `RecordStatusFilter`) in `data.types.ts` and its uses.

### CQ-P2-05 – Unused exports added in the phase

- **Severity:** Low
- **Where:** `packages/sample-data/src/dataset/calendar.ts:82-85`, `packages/sample-data/src/index.ts:6-8`
- **Evidence:**
  - `export function calendarRange(...)` is documented "for tests and the rules document", but nothing
    imports it: it is not in `dataset/index.ts`, and the tests and docs do not use it.
  - `generateRoadNetwork`, `roadNetworkFile` and `ROAD_NETWORK_FILE` were added to the package barrel
    `src/index.ts`, but every user (`cli.ts`, `fixtures.test.ts`) imports them from `./fixtures`, and no
    other package imports them.
  - Related: `@node-rs/argon2` was added to the API's `dependencies` (`apps/api/package.json`), but only the
    seed (`prisma/seed-core.ts`) uses it for now. No file under `src/` imports it yet.
- **Why it matters:** dead exports widen the public surface and their comments mislead ("for tests").
- **Suggested fix:** delete `calendarRange` (or use it in a test), and drop the three barrel exports until a
  consumer needs them. Keep `@node-rs/argon2` in `dependencies` only if Phase 3's PasswordHasher is the
  planned user; otherwise move it to `devDependencies` with `tsx` and `@venzini/sample-data`.

### CQ-P2-06 – Comments that no longer match the code

- **Severity:** Low
- **Where:** `apps/api/prisma/seed-core.ts:3`, `apps/api/scripts/coverage-summary.mjs:6`
- **Evidence:**
  - `seed-core.ts:3` says the seed is "Used by prisma/seed.ts …, scripts/db-reset.ts and the API tests".
    The file is `apps/api/prisma/db-reset.ts`, and there is no `scripts/db-reset.ts`.
  - `coverage-summary.mjs:6` says the highest complexity is measured in "apps/api (src, prisma, test,
    scripts)". Line 49 lints only `['apps/api/src', 'apps/api/prisma', 'apps/api/test']`.
- **Why it matters:** wrong paths and scopes send readers to the wrong file and overstate what the CI
  summary measures.
- **Suggested fix:** change the path to `prisma/db-reset.ts`, and either add `apps/api/scripts` to
  `lintFiles` or remove "scripts" from the comment.

### CQ-P2-07 – Database test helpers copied in each schema spec

- **Severity:** Low
- **Where:** `apps/api/test/api/network-schema.e2e-spec.ts:28-47`, `apps/api/test/api/planning-schema.e2e-spec.ts:37-56`,
  `apps/api/test/api/platform-schema.e2e-spec.ts:27`, `apps/api/test/api/decision-log-protection.e2e-spec.ts:22,32`
- **Evidence:** `async function rejection(sql, params)` appears in 4 files, `commitRejection(statements)` in 2
  and `value<T>(sql)` in 2, each with the same body. jscpd reports 4 clones in `apps/api/test` (61 lines,
  2.18%). The largest is network-schema 25–47 / planning-schema 34–56 (23 lines).
- **Why it matters:** this is under the 3% gate, but every new schema test (Phases 3–6) will copy them
  again, and a fix to one copy (e.g. ROLLBACK handling) will miss the others.
- **Suggested fix:** move them to `apps/api/test/support/` (next to `TestSchema`) as functions that take the
  `Client`, as `decision-log-protection.e2e-spec.ts` already does.

### CQ-P2-08 – `check-seed` builds the whole data set twice

- **Severity:** Low
- **Where:** `apps/api/prisma/check-seed.ts:13,41`
- **Evidence:** `seedDifferences` calls `buildDataset()` (line 13). `main` then calls it again only to count
  tables: `Object.keys(buildDataset().dataset).length` (line 41). Each call regenerates the three-year
  history.
- **Why it matters:** this doubles the CI step's run time for one number, and the message could disagree
  with what was checked.
- **Suggested fix:** have `seedDifferences` also return the number of tables checked (or export a
  `TABLE_COUNT` from the data set), and print that.

## Checked and found fine

- **Complexity of the API code:**
  - Every Phase 2 function in `apps/api/src/data`, `apps/api/prisma/*.ts`, `apps/api/scripts` and
    `packages/contracts` is at 10 or below with no exception.
  - Highest there: `checkResetTarget` (8), `seed` (8), `toValidationFailure` (8), `buildDistanceMatrix` (7),
    `parameterAt` (7), `worstPoint` (7), `complexityRow` (7).
  - `calendarDay` (10) sits at the limit but is a flat list of "if day matches, apply factor"; it reads well.
- **Complexity refactors in the MVP code (P2-T8):** these are small extractions that keep the behaviour and
  lower complexity without new exceptions:
  - `dropTarget` (`apps/web/src/features/planner/edit.ts`);
  - `tankerChange` (`apps/web/src/features/resources/draft.ts`);
  - `isMissing` (`apps/web/src/mocks/http.ts`, `packages/contracts/src/validation.ts`).

  The two `isMissing` copies already existed as inline code before the phase (the mock and the API
  validation are separate); the phase only named them.
- **The 38 MVP exceptions:** each is one line on an MVP function with its measured value, as the P2-T8 rule
  says.
- **Folder layout and purity:**
  - `apps/api/src/data/` has `data.module.ts`, the repository, the cache service, `adapters/`, `engine/`
    and `simulated/`.
  - The `engine/` files (`distance-matrix.ts`, `road-network.ts`, `select-matrix.ts`, `parameter-at.ts`)
    import no NestJS or Prisma (NFR-12), as their headers say. Their small helpers (`relaxThrough`,
    `unreachablePoints`, `gapsOf`, `worstPoint`) keep each function short.
- **Naming:**
  - Prisma models map to the 26 snake_case table names (`fuel_type` … `decision_log_entry`) used in the
    migrations, tests and data set.
  - Module and class names (`DataModule` MOD-DATA, `ReferenceDataRepository`, `DistanceMatrixService`,
    `Simulated{Weather,Events,Distance}Adapter`) and provider names (IF-WEATHER, IF-EVENTS, IF-DIST,
    `PROVIDER_WEATHER/EVENTS/DIST`) match the SDD IDs cited in the code (5.2.2, 5.3.1, 5.6.6, 5.9.9).
  - Note: the SDD PDF could not be rendered in this session (no `pdftoppm`), so Appendix B was checked
    through those cited IDs and the graph's SDD nodes, not page by page.
- **Provider binding:** `DataModule`'s `switch` on `config.providers.*` has no `default`, which TypeScript
  checks as exhaustive over `ProviderSource`. A new adapter is one enum value plus one case, as the comment
  says. `providerSetting()` in `config.schema.ts` avoids repeating the three env entries.
- **`DistanceMatrixService`:** the cache, retry-on-failure and `rebuild(tx?)` contract are short and
  documented, and the comments match the code.
- **Seed scripts:**
  - `seed-core.ts` inserts in a readable, commented order (BR-30, P2-T4 triggers).
  - `seed.ts`, `db-reset.ts` and `check-seed.ts` share `loadRootEnv`, `parseSeedArgs` and
    `SeedRefusedError` rather than copying them.
- **Banned APIs and rules:**
  - No `dangerouslySetInnerHTML`, no raw hex colours and no UI changes beyond the lint comments.
  - The new lint rule bans `Math.random`, `Date.now` and `new Date()` in `packages/sample-data/src`. The
    data set obeys it: `build.ts` only uses `new Date(<value>)`, and randomness comes from `rngFor`.
  - `pnpm lint` passes.
- **Tooling added:** `.jscpd.json` (console reporter, ignores generated files and fixtures), the `dup`,
  `db:*`, `seed` and `export:csv` scripts, and the CI database steps are all used and described in the
  README.
- **Not reviewed for style (generated):** `apps/api/src/generated/prisma`, the migrations' SQL,
  `apps/api/src/data/simulated/road-network.json`, `pnpm-lock.yaml`, `graphify-out/`.
