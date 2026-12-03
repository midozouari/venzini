# Phase review – Phase 2

| Agent        | Phase | Date        | Commit reviewed |
| ------------ | ----- | ----------- | --------------- |
| captain-drop | 2     | 03 Dec 2026 | 342c795         |

| Metric         | Value              |
| -------------- | ------------------ |
| Blockers       | 0                  |
| Total findings | 17                 |
| Verdict        | **Ready to merge** |

Phase 2 (range `fc25ce4...342c795`, P2-T1 to P2-T9, branch `phase-2-database`) was reviewed in all three
areas: security (firewall, 2 findings), testing and quality assurance (nitpick, 9 findings) and code
quality (tidy, 8 findings). After two duplicates were merged, 17 findings remain: no blocker, 2 should
fix and 15 nice to have. The only High finding (CQ-P2-01, merged with QA-P2-01) was moved down one level
to should fix (reason in the table). No secrets were found, the database rights and decision-log
protection were checked and found fine, and every gate passes as reported: statements 88.64%, branches
79.01%, engine lines 100%, 75 / 75 BVA tests and 0.00% duplication on the phase source. The phase is ready
to merge. The two should-fix items should be planned as follow-up tasks, preferably before Phase 3:
the complexity gate is green only because four new Phase 2 functions carry the "MVP baseline"
exception, and ALG-09 exists twice with different rounding guards.

## Blockers

None.

## Should fix

| Rank | Original ID(s)        | Title                                                                                   | File:line                                                                                                                                                                                 | Suggested fix                                                                                                                                                                                                                                                       |
| ---- | --------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | CQ-P2-01 = QA-P2-01   | New Phase 2 functions bypass the complexity gate with "MVP baseline P2-T8" exceptions (33, 17, 20, 13) | `packages/sample-data/src/dataset/build.ts:112`, `packages/sample-data/src/dataset/history.ts:105`, `packages/sample-data/src/dataset/history.ts:199`, `packages/sample-data/src/dataset/scenarios.ts:123` | Split `buildDataset` into per-table-group builders, split `generateHistory` and `generateExternalRows` into helpers, turn `applyScenario` into a `Record<Scenario, …>` table, then remove the four disables. If deferred, relabel honestly (e.g. `Phase 2 debt (N)`) and record them as known gate exceptions. |
| 2    | CQ-P2-02              | ALG-09 (road network and Floyd–Warshall) exists twice, with different rounding          | `apps/api/src/data/engine/distance-matrix.ts:41-159`, `packages/sample-data/src/roads.ts:18-170`, `packages/sample-data/src/dataset/build.ts:171-184`                                     | Keep one implementation (shared pure module, or the generator imports the API engine's `buildDistanceMatrix` / `toDistanceEntries` / `roadMinutes`), and have `build.ts` call the same `toDistanceEntries`.                                                         |

Rank change: CQ-P2-01 (High) moved to **should fix**. Both reviews accept a deferral path (relabel and
record as known debt), the code is the deterministic seed generator rather than request-reachable code,
and nitpick, who owns the gate, rated it Medium.

## Nice to have

| Rank | Original ID(s)       | Title                                                                                    | File:line                                                                                                                                         | Suggested fix                                                                                                                                                                       |
| ---- | -------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3    | SEC-P2-01            | Demo-account seeding is on by default, also in the production compose file              | `docker-compose.yml:50`, `apps/api/docker-migrate.sh:17`, `.env.example:48`                                                                       | Default `${SEED_ON_START:-false}` in `docker-compose.yml` and `docker-migrate.sh`; keep `true` only in `.env.example` or `docker-compose.dev.yml`.                                      |
| 4    | SEC-P2-02            | Review agents' read-only guard can be bypassed with `&`, `&>` and some filter flags      | `.claude/hooks/agent-guard.mjs:41`, `.claude/hooks/agent-guard.mjs:86-88`, `.claude/hooks/agent-guard.mjs:27`                                     | Refuse a single `&`, every form of `>`, `sort -o`, a second `uniq` operand and `rg --pre`; add a unit test with these cases.                                                         |
| 5    | QA-P2-02             | Invalid external-factor rows and the reversed event range are never tested               | `apps/api/src/data/adapters/simulated-weather.adapter.ts:28`, `apps/api/src/data/adapters/simulated-events.adapter.ts:19`, `apps/api/src/data/reference-data.repository.ts:214-216` | Insert one malformed `external_factor` row per kind; assert weather gives `ERR-AI-02`, event and calendar days are skipped, and a reversed event range returns `[]`.                  |
| 6    | QA-P2-03             | Repository status filters and the "active only" rule of `dataUnavailable` are untested   | `apps/api/src/data/reference-data.repository.ts:69`, `:133`, `:149`, `:105-115`                                                                   | Set a station and a tanker or driver inactive; assert filtered lists exclude them and an inactive station with a null level is not in `dataUnavailable()`.                           |
| 7    | QA-P2-04             | Distance cache's "failed read is not kept" path is untested                              | `apps/api/src/data/distance-matrix.service.ts:37-40`                                                                                              | Unit test with a fake `PrismaService` whose first `findMany` rejects and second resolves.                                                                                           |
| 8    | QA-P2-05             | Two branches of the new-station road rule are never taken                                | `apps/api/src/data/engine/road-network.ts:51`, `:55`                                                                                              | Add `roadsFor` cases with two adjacent new stations (single road) and two equidistant points (lower ID wins).                                                                       |
| 9    | QA-P2-06             | `DEMO_PASSWORD` minimum length (10) has no boundary test                                 | `apps/api/test/api/seed.e2e-spec.ts:161-166`, `apps/api/prisma/seed-core.ts:54`                                                                   | Add `checkDemoPassword('a'.repeat(9))` (throws) and `'a'.repeat(10)` (accepted).                                                                                                    |
| 10   | QA-P2-07             | Two tests have no assertion                                                              | `apps/api/test/api/decision-log-protection.e2e-spec.ts:323-328`, `:330-335`                                                                       | Read the rows back and assert the new values, as the tests at `:301-321` do.                                                                                                       |
| 11   | QA-P2-08             | New Phase 2 seed and generator logic is outside the coverage measurement                 | `apps/api/vitest.config.mts:48`                                                                                                                   | Add `prisma/**/*.ts` to the API coverage `include` (or report it separately) and show `packages/sample-data` coverage in the CI summary.                                             |
| 12   | QA-P2-09 = CQ-P2-06  | Comments that no longer match the code (coverage-summary scope, seed-core path)          | `apps/api/scripts/coverage-summary.mjs:6`, `:49`, `apps/api/prisma/seed-core.ts:3`                                                                | Add `'apps/api/scripts'` to `lintFiles` or drop "scripts" from the comment; change `scripts/db-reset.ts` to `prisma/db-reset.ts`.                                                    |
| 13   | CQ-P2-03             | Weather and event value shapes declared three times, with clashing names                 | `packages/contracts/src/providers.ts:13-17,40-48,74`, `packages/sample-data/src/dataset/history.ts:19-28`                                         | Import `WeatherCondition`, `WeatherValue` and `EventValue` as types from `@venzini/contracts` in `dataset/history.ts`.                                                               |
| 14   | CQ-P2-04             | `StationFilter` is used to filter warehouses, tankers and drivers                        | `apps/api/src/data/data.types.ts:71`, `apps/api/src/data/reference-data.repository.ts:117,131,147`                                                | Rename to `StatusFilter` (or `RecordStatusFilter`) and update its uses.                                                                                                             |
| 15   | CQ-P2-05             | Unused exports added in the phase                                                        | `packages/sample-data/src/dataset/calendar.ts:82-85`, `packages/sample-data/src/index.ts:6-8`                                                     | Delete `calendarRange` (or use it in a test), drop the three barrel exports; keep `@node-rs/argon2` in `dependencies` only if Phase 3's PasswordHasher uses it.                       |
| 16   | CQ-P2-07             | Database test helpers copied in each schema spec                                         | `apps/api/test/api/network-schema.e2e-spec.ts:28-47`, `apps/api/test/api/planning-schema.e2e-spec.ts:37-56`, `apps/api/test/api/platform-schema.e2e-spec.ts:27`, `apps/api/test/api/decision-log-protection.e2e-spec.ts:22,32` | Move `rejection`, `commitRejection` and `value` to `apps/api/test/support/` as functions that take the `Client`.                                                                     |
| 17   | CQ-P2-08             | `check-seed` builds the whole data set twice                                             | `apps/api/prisma/check-seed.ts:13,41`                                                                                                             | Have `seedDifferences` return the table count (or export a `TABLE_COUNT`) and print that.                                                                                           |

## Gate numbers (as reported)

From nitpick (`stqa.md`), measured with `pnpm test:cov` (21 files, 300 tests, all passed) and `pnpm lint`:

| Gate                                 | Threshold | Measured                                                                | Result                               |
| ------------------------------------ | --------- | ----------------------------------------------------------------------- | ------------------------------------ |
| Statements coverage (`apps/api/src`) | ≥ 80%     | 88.64% (445 / 502)                                                      | Pass                                 |
| Branches coverage (`apps/api/src`)   | ≥ 70%     | 79.01% (192 / 243)                                                      | Pass                                 |
| Engine lines (`src/**/engine/**`)    | ≥ 80%     | 100% lines (99.30% statements, 93.15% branches)                         | Pass                                 |
| Cyclomatic complexity                | ≤ 10      | `pnpm lint` exit 0, but 4 new Phase 2 functions are exempted (QA-P2-01) | Pass with an exemption, see QA-P2-01 |
| BVA tests on CHECK constraints       | all pass  | 75 / 75 `BVA:` tests passed                                             | Pass                                 |
| Duplication                          | < 3%      | Refer to tidy                                                           | Refer to tidy                        |
| Vulnerabilities, MAPE                | –         | Planned (Phase 3, Phases 4 to 6)                                        | Planned                              |

From tidy (`code-quality.md`):

| Metric             | Value                                                                                                                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Highest complexity | 33, `buildDataset` (`packages/sample-data/src/dataset/build.ts:113`), hidden by an inline exception (CQ-P2-01). Highest phase function without an exception: 10, `calendarDay` (`packages/sample-data/src/dataset/calendar.ts:48`). |
| Duplication %      | 0.00% (0 clones; 58 files, 5,785 lines) on the phase source. Phase API tests (`apps/api/test`): 2.18% (61 lines, 4 clones). Whole `apps` + `packages`: 0.90%.                                         |

## Duplicates merged

- **CQ-P2-01 = QA-P2-01:** the same four "MVP baseline P2-T8" complexity exemptions on new Phase 2
  functions (`build.ts:112`, `history.ts:105`, `history.ts:199`, `scenarios.ts:123`). Severities differed
  (High / Medium); the merged entry is ranked should fix (see the rank-change note).
- **QA-P2-09 = CQ-P2-06:** the `coverage-summary.mjs:6` comment that claims `scripts` is linted while
  line 49 does not lint it. CQ-P2-06 also covers the wrong `scripts/db-reset.ts` path in
  `seed-core.ts:3`; both parts are kept in the merged entry.
