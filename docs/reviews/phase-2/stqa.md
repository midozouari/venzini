# Testing and quality assurance – Phase 2

| Agent   | Phase | Date        | Commit reviewed |
| ------- | ----- | ----------- | --------------- |
| nitpick | 2     | 03 Dec 2026 | 342c795         |

| Metric        | Value                        |
| ------------- | ---------------------------- |
| Statements %  | 88.64% (445 / 502)           |
| Branches %    | 79.01% (192 / 243)           |
| Defects found | 9 (0 High, 1 Medium, 8 Low)  |

Scope: `git diff fc25ce4...342c795` (P2-T1 to P2-T9). Measured with `pnpm test:cov` on the local test
database (21 files, 300 tests, all passed, 91.9 s) and `pnpm lint` (exit 0). Per `docs/stqa-plan.md`,
Phase 2 owns the coverage gates and BVA on the database CHECK constraints. Security scanning, injection
and XSS tests are planned for Phase 3. Decision tables, state transitions, BVA on the engines and MAPE
are planned for Phases 4 to 6. Performance tests and the full ZAP scan are planned for Phase 8.

## Gates

| Gate                                    | Threshold | Measured                                                            | Result                    |
| --------------------------------------- | --------- | ------------------------------------------------------------------- | ------------------------- |
| Statements coverage (`apps/api/src`)    | ≥ 80%     | 88.64%                                                              | Pass                      |
| Branches coverage (`apps/api/src`)      | ≥ 70%     | 79.01%                                                              | Pass                      |
| Engine lines (`src/**/engine/**`)       | ≥ 80%     | 100% lines (99.30% statements, 93.15% branches)                     | Pass                      |
| Cyclomatic complexity                   | ≤ 10      | `pnpm lint` exit 0, but 4 new Phase 2 functions are exempted (QA-P2-01) | Pass with an exemption, see QA-P2-01 |
| BVA tests on CHECK constraints          | all pass  | 75 / 75 `BVA:` tests passed                                         | Pass                      |
| Duplication                             | < 3%      | Measured by tidy (`pnpm dup`, `.jscpd.json`); see `code-quality.md` | Refer to tidy             |
| Vulnerabilities, MAPE                   | –         | Planned (Phase 3, Phases 4 to 6)                                     | Planned                   |

## Techniques used

| Technique                     | Used?   | Example test                                                                                                                                                                                                 |
| ----------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Equivalence partitioning      | Yes     | `platform-schema.e2e-spec.ts` "accepts only the three roles (FR-02)"; `planning-schema.e2e-spec.ts` "accepts RISK-01 to RISK-07 …" (valid class RISK-01/07, invalid RISK-08); `select-matrix.spec.ts` "lists an unknown point as missing" |
| Boundary value analysis       | Yes     | `check-constraints-bva.e2e-spec.ts` (75 probes: min − 1 / min / max / max + 1 on every numeric CHECK); `planning-schema.e2e-spec.ts` BR-27 confidence 69/70; `distance-matrix.spec.ts` road speed at 12 / 12.01 km; `parameter-at.spec.ts` valid_from at the exact instant and 1 ms before |
| Decision tables               | Partial | Not a phase deliverable (Phases 4 to 6). Closest: `decision-log-protection.e2e-spec.ts` rights × role matrix (`has_table_privilege` for SELECT/INSERT/UPDATE/DELETE/TRUNCATE); `seed.e2e-spec.ts` `checkResetTarget` host/port/db/env combinations |
| State transitions             | Partial | Not a phase deliverable (Phases 4 to 6). The database side of SM-01 is tested: `decision-log-protection.e2e-spec.ts` "refuses reopening the plan" (decided → edited) and "refuses deciding a stop after the plan was switched to decided" |
| Use-case tests                | No      | Not expected yet: no endpoint in Phase 2 (DataModule has no HTTP routes); Playwright MVP suite unchanged                                                                                                    |
| Statement / branch coverage   | Yes     | Istanbul through `vitest.config.mts` thresholds; CI summary from `scripts/coverage-summary.mjs`                                                                                                              |
| Gray box, DB-aware API tests  | Yes     | `data-module.e2e-spec.ts` (real Nest module on a seeded schema, then reads back `distance_entry` as stored); `decision-log-protection.e2e-spec.ts` (venzini_app and venzini_owner, triggers, `pg_trigger` state); `seed.e2e-spec.ts` (row counts, sequences, Argon2id hashes) |

## Findings

### QA-P2-01 – Complexity gate switched off for new Phase 2 functions as an "MVP baseline"

- **Severity:** Medium
- **Where:** `packages/sample-data/src/dataset/build.ts:112`, `packages/sample-data/src/dataset/history.ts:105`,
  `packages/sample-data/src/dataset/history.ts:199`, `packages/sample-data/src/dataset/scenarios.ts:123`
- **Evidence:** `// eslint-disable-next-line complexity -- MVP baseline P2-T8 (33)` above
  `export function buildDataset()`. The same exemption appears above `generateExternalRows` (17), `generateHistory` (20)
  and `applyScenario` (13). All four files were added in this phase (`git diff --diff-filter=A` lists
  `packages/sample-data/src/dataset/*`), so they are not MVP code. The rule itself says
  `packages/config/eslint.config.js:69-70`: "MVP functions above it carry a one-line exception 'MVP
  baseline P2-T8 (N)'; new code never does."
- **Why it matters:** STQA gate "Cyclomatic complexity ≤ 10 per function". `pnpm lint` passes only because
  of these four exemptions. `buildDataset` has V(G) = 33, more than 3 times the limit, and is the
  function the seed and every API test that uses seeding depend on. The "MVP baseline" label also hides new debt
  inside the accepted MVP debt, so later phases will not count it as new.
- **Suggested fix:** split the four functions until each is ≤ 10, and remove the disables. If that is
  deferred, label them honestly (for example `Phase 2 debt (N)`) and record them as known gate exceptions.

### QA-P2-02 – Invalid external-factor rows and the reversed event range are never tested

- **Severity:** Low
- **Where:** `apps/api/src/data/adapters/simulated-weather.adapter.ts:28`,
  `apps/api/src/data/adapters/simulated-events.adapter.ts:19` and `:28-29`,
  `apps/api/src/data/reference-data.repository.ts:214-216`
- **Evidence:** The coverage report marks `if (value) this.logger.warn(...)` (weather), `if (end < start) return [];`
  and `this.logger.warn(...); return [];` (events), and `this.logger.warn(...); continue;` (calendar) as not covered.
  `data-module.e2e-spec.ts` tests a missing weather day and a reversed weather range, but never a stored row
  whose `value` fails `WeatherValue`, `EventValue` or `CalendarValue`, and never a reversed event range.
- **Why it matters:** The adapter's documented behaviour (SDD 5.6.6, ERR-AI-02) is that "a day without a *usable*
  weather row" counts as not available, never as an error. The invalid-row path is the only code that makes
  that true for bad JSON, and the events and calendar readers have the same untested skip path. The
  "missing data as documented values" rule is only partly tested.
- **Suggested fix:** in `data-module.e2e-spec.ts`, insert one malformed `external_factor` row per kind as owner.
  Then assert that weather gives `{ available: false, code: 'ERR-AI-02' }`, that the event and calendar day are skipped,
  and that `events(area, '2026-11-03', '2026-11-02')` returns `[]`.

### QA-P2-03 – Status filters of the repository and the "active only" rule of dataUnavailable are untested

- **Severity:** Low
- **Where:** `apps/api/src/data/reference-data.repository.ts:69`, `:133`, `:149` and `:105-115`
- **Evidence:** The `filter.status ? { status: filter.status } : {}` true branch is "branch not covered" for
  `stations`, `tankers` and `drivers`. `dataUnavailable()` reads `this.tanks({ status: 'active' })`, but the only
  station without a level in the tests (ST017) is active. No test has an inactive station without a level,
  so nothing checks that it is left out.
- **Why it matters:** SRS FR-46 exception / ERR-DATA-01 lists only *active* stations as data unavailable, and Phase 3
  to 6 callers will rely on these filters (API-05, API-06, ALG-03). Without a test, a mistake in the filter would go
  unnoticed until those phases.
- **Suggested fix:** add a test that sets one station and one tanker or driver to inactive. Assert the filtered
  lists leave them out, and assert that an inactive station with a null level is not in `dataUnavailable()`.

### QA-P2-04 – The distance cache's "failed read is not kept" path is untested

- **Severity:** Low
- **Where:** `apps/api/src/data/distance-matrix.service.ts:37-40`
- **Evidence:** `loading.catch(() => { if (this.cache === loading) this.cache = null; });`. The coverage report marks this
  statement as not covered (service branches 66.66%).
- **Why it matters:** The comment promises "A failed read is not kept: the next call tries again". If this
  regresses, one database error makes IF-DIST (ERR-DATA-02 path, SDD 5.6.6) fail until the process restarts.
- **Suggested fix:** add a unit test with a fake `PrismaService` whose first `distanceEntry.findMany` rejects and whose
  second one resolves. Assert that the first `entries()` rejects and the second one resolves.

### QA-P2-05 – Two branches of the new-station road rule (P2-T7) are never taken

- **Severity:** Low
- **Where:** `apps/api/src/data/engine/road-network.ts:51` and `:55`
- **Evidence:** The coverage report shows the tie-break `(x.q.id < y.q.id ? -1 : 1)` as "branch not covered", and
  `if (pairs.has(\`${a}|${b}\`)) continue;` as "if path not taken". `road-network.spec.ts` adds or moves only
  one station at a time.
- **Why it matters:** The documented rule (docstring and `docs/sample-data-rules.md`) is "nearest first, ties by ID".
  It also must not add the same road twice when two new or moved stations are each other's nearest
  points. Both paths are reached as soon as Phase 3 creates or moves stations. The engine still reaches
  100% lines, which hides these two gaps.
- **Suggested fix:** add a `roadsFor` case with two new stations next to each other (assert a single road between
  them) and one with two points at the same distance (assert the lower ID wins).

### QA-P2-06 – DEMO_PASSWORD minimum length (10) has no boundary test

- **Severity:** Low
- **Where:** `apps/api/test/api/seed.e2e-spec.ts:161-166` against `apps/api/prisma/seed-core.ts:54`
- **Evidence:** The rule is `if (password.length < 10)` (SRS DE-01). The test tries only `''`, `'short'` (5) and the
  placeholder. Neither 9 characters (refused) nor exactly 10 (accepted) is probed.
- **Why it matters:** BVA is the Phase 2 technique. An off-by-one (`<= 10`) would pass the current test.
- **Suggested fix:** add `checkDemoPassword('a'.repeat(9))` (throws `SeedRefusedError`) and `'a'.repeat(10)`
  (returns it). The function is exported and pure, so this needs no database.

### QA-P2-07 – Two tests have no assertion

- **Severity:** Low
- **Where:** `apps/api/test/api/decision-log-protection.e2e-spec.ts:323-328` and `:330-335`
- **Evidence:** "lets a cancelled trip carry its reason (SM-03)" and "leaves plans that are not decided writable"
  only run `UPDATE` statements. They contain no `expect`, and nothing reads the row back.
- **Why it matters:** They pass if the statement does not throw. A trigger that silently drops the change, for example
  a `BEFORE UPDATE … RETURN NULL`, would still pass. So the test does not fully prove what its name says.
- **Suggested fix:** read back `trip_status`/`cancel_reason`, and `km`/`final_l`/`status`, and assert the
  new values, as the neighbouring tests at `:301-321` do.

### QA-P2-08 – New Phase 2 logic outside the coverage measurement

- **Severity:** Low
- **Where:** `apps/api/vitest.config.mts:48`
- **Evidence:** `include: ['src/**/*.ts']`. The Phase 2 seed and reset code (`apps/api/prisma/seed-core.ts`,
  `seed.ts`, `db-reset.ts`, `check-seed.ts`, about 380 lines with guards and refusals) and the new generator
  `packages/sample-data/src/dataset/*` (about 1,900 lines) are exercised by `seed.e2e-spec.ts`, `dataset.test.ts` and
  `scenarios.test.ts`. They are not part of any coverage figure.
- **Why it matters:** The reported 88.64% / 79.01% cover only `apps/api/src` (502 statements). The phase's largest
  logic, the seed and the generator, has no measured coverage, so the gates cannot catch gaps there (for example
  QA-P2-06).
- **Suggested fix:** add `prisma/**/*.ts` to the API coverage `include`, or report it as a separate figure. Run
  `vitest --coverage` for `packages/sample-data` and show it in the CI summary (no gate needed for generator code).

### QA-P2-09 – The CI complexity row claims to measure `scripts`, but it does not lint it

- **Severity:** Low
- **Where:** `apps/api/scripts/coverage-summary.mjs:6` and `:49`
- **Evidence:** The header says "highest cyclomatic complexity of a function in apps/api (src, prisma, test,
  scripts)", but the code calls `eslint.lintFiles(['apps/api/src', 'apps/api/prisma', 'apps/api/test'])`.
- **Why it matters:** The CI run summary is the metric record for the report. The reported maximum leaves out
  `apps/api/scripts`, which is not what it claims to cover. The gate itself (`pnpm lint`) still covers the folder.
- **Suggested fix:** add `'apps/api/scripts'` to `lintFiles`, or correct the comment.

## Checked and found fine

- **BVA on CHECK constraints (the Phase 2 deliverable):** every numeric or range CHECK in the three P2
  migrations has min − 1 / min / max / max + 1 probes (or both sides of a strict `>`) in
  `check-constraints-bva.e2e-spec.ts`. Each probe runs in its own rolled-back transaction and checks
  SQLSTATE 23514 and the constraint name. The non-numeric CHECKs (`tank_level_reading_check`,
  `distance_entry_points_check`, `forecast_baseline_note_check`, `route_cancel_reason_check`, `risk_type_check`,
  `decision_log_entry_stop_check`) are covered by equivalence-class tests in the schema specs. The
  `varchar(40)` / `varchar(100)` cases are labelled with SQLSTATE 22001, so they do not pretend to test the CHECK.
- **Gray box on roles and triggers:** `decision-log-protection.e2e-spec.ts` tests both layers of ADR-08 / NFR-14
  (venzini_app has no rights, and the trigger stops even the owner, `TRUNCATE plan CASCADE` included). It also checks that the
  triggers stay enabled, and covers DE-15 read-only decided plans with an `it.each` over 13 changes, for both roles.
- **Engine tests:** ALG-09 is tested against the SDD 5.9.9 worked example (14.0 km direct against 5.2 + 6.1 via k),
  plus symmetry, multi-hop paths, unreachable points (ERR-DATA-02) and the rounding to TBL-25 (0.004 km gives 0.01 km
  and 1 min). The API test proves that the engine and the seed give identical 506 rows, and that a rolled-back
  `rebuild(tx)` leaves them unchanged. `parameterAt` is tested at the exact `valid_from` instant (TBL-26).
- **Seed:** row counts for all 26 tables, sequence positions, Argon2id parameters and per-account salts, BR-30 locks,
  all-or-nothing on failure (including the sequence reset), the refuse/skip second seed and the `db:reset` host/port/env
  guard are all tested on real schemas.
- **Coverage set-up:** Istanbul thresholds in `vitest.config.mts` match the plan (80 / 70 / engine lines 80).
  Generated and spec files are excluded. CI runs `pnpm test:cov` and then `coverage-summary.mjs`.
- **Complexity of the new API code:** no `complexity` exemption in `apps/api` (only in the web MVP files and the
  sample-data files of QA-P2-01). `pnpm lint` exits 0.
- **Test isolation:** each API spec creates and drops its own schema through `TestSchema`. The BVA probes are
  independent. Order dependence inside `data-module.e2e-spec.ts` (distance cache, rebuild) is deliberate,
  and each step puts back the seeded rows.
