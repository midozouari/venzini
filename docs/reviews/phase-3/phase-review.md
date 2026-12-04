# Phase review – Phase 3

| Agent        | Phase | Date        | Commit reviewed |
| ------------ | ----- | ----------- | --------------- |
| captain-drop | 3     | 04 Dec 2026 | bee9f9a         |

| Metric         | Value          |
| -------------- | -------------- |
| Blockers       | 0              |
| Total findings | 5              |
| Verdict        | Ready to merge |

Scope note: this was a slim review by the user's choice. Only `security.md` (firewall) and `stqa.md` (nitpick) exist. `code-quality.md` (tidy) was skipped on purpose, because SonarQube and jscpd in CI cover cleanup and duplication. Code quality is therefore not reviewed by an agent in this phase. This is a choice, not a failure.

## Summary

The two reviews found no High finding, so there is no blocker and the phase is ready to merge. Security found 3 Low items (a placeholder `JWT_SECRET` is accepted, the demo seed is on by default, CI actions and images are pinned by tag and not by digest). STQA found 2 Low items (the config loader and `main.ts` have no test, and a few defensive branches are never taken). No finding was merged, because no two reviews describe the same file and problem. No severity was changed. All 5 findings are nice to have and can be planned as follow-up tasks. Coverage gates pass (statements 94.42%, branches 89.89%) and 841 tests pass.

## Blockers

None.

## Should fix

None.

## Nice to have

| Rank | Original ID(s) | Title | file:line | Suggested fix |
| ---- | -------------- | ----- | --------- | ------------- |
| 1 | SEC-P3-02 | Demo seed is on by default now that login is real | `docker-compose.yml:50`, `apps/api/docker-migrate.sh:17`, `.env.example:54` | Default `SEED_ON_START` to `false` in compose and the script, with `true` only in the dev `.env` example, or print a loud warning when the seed runs with `NODE_ENV=production`. Check SDD 5.11.2 first. |
| 2 | SEC-P3-01 | A placeholder JWT_SECRET is accepted | `apps/api/src/core/config/config.schema.ts:73-77`, `.env.example:40`, `docker-compose.yml:82` | In production, refuse a `JWT_SECRET` that starts with `change-me` (same rule as the seed), with a message that names the rule and not the value. |
| 3 | SEC-P3-03 | CI actions and images are pinned by tag, not by digest | `.github/workflows/ci.yml:35,44,115`, `.github/workflows/zap.yml:49,67,184` | Pin third-party actions and the two Docker images to commit SHAs or digests, with the version in a comment, and let Dependabot update them. |
| 4 | QA-P3-01 | Config loader and `main.ts` bootstrap have no test | `apps/api/src/core/config/config.ts:19-21,42-46`, `apps/api/src/main.ts:14-73` | Add a unit test for `getConfig` (cached value, production skips `.env`) and a small boot test of `main.ts`, or exclude `main.ts` from coverage on purpose with a comment. |
| 5 | QA-P3-02 | A few new branches are never taken | `apps/api/src/auth/session.repository.ts:81`, `apps/api/src/auth/session.guard.ts:35-45`, `apps/api/src/core/security/csrf.guard.ts:32,38`, `apps/api/src/admin/station.repository.ts:28-35,131` | One unit case each in `csrf.guard.spec.ts` and a `session.guard` spec with a request that has no `ip`, plus one repository call without a transaction. |

Ranking inside this section follows the reviews' own evidence: the two security items on defaults come first because they affect deployment, then the supply-chain pin, then the two test gaps.

## Gate numbers (copied as reported)

From nitpick (`stqa.md`):

| Gate                              | Threshold | Measured                                              | Result |
| --------------------------------- | --------- | ----------------------------------------------------- | ------ |
| Statements (apps/api)             | >= 80%    | 94.42% (966/1023)                                     | Pass   |
| Branches (apps/api)               | >= 70%    | 89.89% (498/554)                                      | Pass   |
| Engine lines (`src/**/engine/**`) | >= 80%    | 100% (src/data/engine, incl. new serving-warehouse)   | Pass   |
| Cyclomatic complexity             | <= 10     | `pnpm lint` clean (no complexity error)               | Pass   |
| Duplication                       | < 3%      | Measured by tidy (`pnpm dup`); not repeated here      | See tidy |
| Vulnerabilities 0 critical/high   | 0         | Snyk, ZAP and Sonar are wired in CI (P3-T9); results are firewall's and CI's, not run here | Planned in CI |

Run reported by nitpick: `pnpm test:cov`, 46 files, 841 tests, all passed. Defects found: 0.

From tidy: none. tidy was skipped on purpose, so no duplication number was reported by an agent for this phase (see the scope note above; jscpd and SonarQube in CI cover it).

From firewall: High 0 / Medium 0 / Low 3, secrets found 0.

## Duplicates merged

None. No two findings from different agents describe the same file and problem.
