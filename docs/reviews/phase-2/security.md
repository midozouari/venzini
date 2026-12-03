# Security review – Phase 2

| Agent    | Phase | Date        | Commit reviewed |
| -------- | ----- | ----------- | --------------- |
| firewall | 2     | 03 Dec 2026 | 342c795         |

| Metric               | Value                     |
| -------------------- | ------------------------- |
| Findings by severity | High 0 / Medium 0 / Low 2 |
| Secrets found        | 0                         |

Scope: `git diff fc25ce4...342c795` (base = `origin/main`, the Phase 1 merge; 11 commits, P2-T1 to
P2-T9, 120 files). Code added by Phase 1 is out of scope. The SDD PDF could not be rendered in this
environment (no `pdftoppm`), so the SDD references below (5.5.5, 5.11.2, 6.1.1) are the ones quoted in the
code comments, `.env.example` and `docs/prompt_log.md`, not re-read from the PDF.

## Findings

### SEC-P2-01 – Demo-account seeding is on by default, also in the production compose file

- **Severity:** Low
- **Where:** `docker-compose.yml:50`, `apps/api/docker-migrate.sh:17`, `.env.example:48`
- **Evidence:** `SEED_ON_START: ${SEED_ON_START:-true}` in the default (production-mode) compose file,
  `if [ "${SEED_ON_START:-true}" = "true" ]; then` in the migrate script, and `SEED_ON_START=true` in
  `.env.example`. On an empty database the seed creates every sample account (manager, dispatcher,
  admin) with the one shared `DEMO_PASSWORD` (`apps/api/prisma/seed-core.ts:82-87`).
- **Why it matters:** OWASP A05 (insecure default) and A07 (shared credentials). A deployment that copies
  `.env.example` and sets a `DEMO_PASSWORD` gets a working admin account whose password every demo user
  knows; the safe behaviour depends on the operator remembering to switch a flag off. Mitigations
  already in place: `checkDemoPassword` (`seed-core.ts:52-61`: at least 10 characters, the `change-me`
  placeholder refused; with no password the migrate container fails, so the API does not start), the
  seed fills only an empty database, and the warnings in `.env.example:47`, `docker-compose.yml:35`,
  `docker-migrate.sh:15-16` and `README.md:218`. The user approved this default for the local demo
  deployment (prompt log, Entry 41), so this is a hardening note, not a defect.
- **Suggested fix:** make the safe value the default where nothing is set: `${SEED_ON_START:-false}` in
  `docker-compose.yml` and `docker-migrate.sh`, and keep `SEED_ON_START=true` only in `.env.example` or
  `docker-compose.dev.yml` for the local demo.

### SEC-P2-02 – The review agents' read-only guard can be bypassed with `&`, `&>` and some filter flags

- **Severity:** Low
- **Where:** `.claude/hooks/agent-guard.mjs:41`, `.claude/hooks/agent-guard.mjs:86-88`, `.claude/hooks/agent-guard.mjs:27`
- **Evidence:**
  - The redirection rule `{ re: /(^|[^0-9&])>|[0-9]>(?!&1|\s*\/dev\/null)/, ... }` excludes a `>`
    that follows `&`, so `&>file` is not caught.
  - The command is split only on `.split(/\|\||&&|\||;|\n/)`, so a single `&` (run in background, then
    the next command) is not a separator. A command such as `git log &>x` or `git log & <any command>`
    is one part that matches `/^git (diff|log|...)( |$)/` and is allowed.
  - The filter allow-list `/^(head|tail|wc|sort|uniq|cut|grep|rg)( |$)/` accepts flags that write
    files or run programs: `sort -o FILE`, `uniq IN OUT` (second operand is an output file) and
    `rg --pre=COMMAND` (runs a program on every file). Only the long `--output` form is forbidden.
- **Why it matters:** OWASP A04/A08 (integrity of the review process). The hook is the control that
  enforces rule 1 of `docs/reviews/README.md` ("Read-only. ... The guard hook enforces this"). With
  these gaps a review agent could write or delete files, or run any program, while the hook reports it
  as read-only. Impact is limited to the developer's workstation (no production path, no secrets
  involved) and the agents are also told to stay read-only, hence Low. Found by reading the code; not
  exercised.
- **Suggested fix:** refuse any single `&` that is not part of `&&` (for example forbid `/(^|[^&])&(?!&)/`
  after removing `2>&1`), refuse `>` in every form (`&>`, `>|`), refuse `-o` for `sort`, a second
  file operand for `uniq` (or drop `uniq`/`sort` from the list) and `--pre` for `rg`; add a small
  unit test with these cases.

## Checked and found fine

- **Secrets (0 found):** every credential added in the range is a placeholder or a throwaway value.
  `.env.example` adds `DEMO_PASSWORD=change-me-demo-password` (and the seed refuses any `change-me`
  value); CI adds `MIGRATE_DATABASE_URL` with the existing fake `ci-owner-password` and
  `DEMO_PASSWORD: ci-demo-password-only` for its own service database, no GitHub secrets; tests use
  `test-demo-password`, `u:p` and `venzini_owner:x`, clearly fake. The user's real generated
  `DEMO_PASSWORD` lives only in the git-ignored local `.env` and is "never shown" in
  `docs/prompt_log.md`. No keys or tokens. The new `packages/sample-data/out/` CSV export is
  git-ignored; `.dockerignore` only re-includes `packages/sample-data/src`.
- **Roles and database rights (SDD 5.5.5):** the decision log is protected in two layers
  (`20261203140000_decision_log_protection/migration.sql`): row and statement triggers refuse
  `UPDATE`, `DELETE` and `TRUNCATE` for every role, and `REVOKE UPDATE, DELETE, TRUNCATE ON
  "decision_log_entry" FROM venzini_app` leaves the runtime role `INSERT`/`SELECT` only; the log's foreign
  keys are `ON DELETE RESTRICT ON UPDATE RESTRICT`. Decided plans and their routes, stops, quantities,
  risks and edits are read-only through `guard_decided_plan`, with only the dispatcher trip columns
  writable. Locked resource days are guarded by `guard_resource_day_locked` (BR-30). No `SECURITY
  DEFINER` function; functions that read tables use `SET search_path FROM CURRENT` (no search-path
  hijack). `db-reset.ts:62-71` re-applies the same rights as the Phase 1 init script (`REVOKE CREATE ON
  SCHEMA public FROM PUBLIC`, DML and sequence usage only for `venzini_app`). The `api` container still
  gets only `DATABASE_URL` as `venzini_app`; the owner URL and `DEMO_PASSWORD` go only to the one-shot
  `migrate` container, and the config schema reads neither.
- **A01 access control / RBAC (SDD 6.1.1):** Phase 2 adds no HTTP endpoint. `DataModule`
  (`apps/api/src/data/data.module.ts`) has providers only ("No HTTP endpoints"), so the RBAC matrix is not
  exercised until the auth phase. `test-app.ts` changes only the test connection strings.
- **A02 cryptography:** sample passwords are hashed with Argon2id (`@node-rs/argon2` 2.2.2 pinned,
  m=19456 KiB, t=2, p=1, the ADR-07 values quoted in `seed-core.ts:20-21`), one random salt per account
  (the API test checks 7 distinct hashes); the data set itself holds no password, and the plain value is
  never stored or printed.
- **A03 injection:** no request-reachable SQL. The new repository and adapters use Prisma only (no
  `$queryRaw`/`$executeRaw` in `apps/api/src/data`). In the seed, table and column names come from the
  code's own `Dataset` keys and every value is bound (`json_populate_recordset(NULL::"t", $1::json)`,
  `ANY($1)`, `setval($1::regclass, $2)`); `check-seed.ts` interpolates only `Dataset` keys. `db-reset.ts`
  interpolates the owner name from the operator's own `MIGRATE_DATABASE_URL` and a constant database
  name (local CLI, after the target check). `execFileSync(process.execPath, [prismaCli, 'migrate',
  'deploy'])` uses an argument array, no shell. String-built SQL in the API tests uses constant test
  data. The CSV export quotes fields and only writes the generator's fixed fake data.
- **A04 insecure design / destructive scripts:** `db:reset` refuses `NODE_ENV=production` and anything
  but `localhost|127.0.0.1:5433/venzini` before connecting (`db-reset.ts:16-33`, covered by tests); the
  seed runs in one transaction with an exclusive table lock, refuses (or, on Docker start, skips) a
  non-empty database and rolls everything back on error.
- **A05 configuration and Docker:** `PROVIDER_*` accept only `simulated` (Zod enum, error names the
  variable, never the value). Compose publishes no new port. The `api` image does not get the
  sample-data generator, `tsx` or the seed variables (they are only in the `migrate` target and its
  environment). Seeding default: see SEC-P2-01.
- **A06 components:** new packages are pinned exactly or by caret under the frozen lockfile
  (`@node-rs/argon2` 2.2.2, `@vitest/coverage-istanbul` 5.0.5, `jscpd` 5.4.3, `tsx` ^4.23.15 as a
  devDependency); CI and Docker install with `--frozen-lockfile`. No network scan was run.
- **A07 authentication:** no login exists yet. Seeded sessions all have `revoked_at` set and use RFC 5737
  documentation IPs (`build.ts:208-216`); `app_user.login` is unique case-insensitively with a 3-40
  length check. The seeded lock of `rania.m` is sample state, not a control.
- **A08 integrity (migrations, seed, CI):** migrations are new files (earlier ones not edited) applied
  only by `prisma migrate deploy` as the owner; CI now checks all migrations on a fresh database, schema
  drift, the seed, row counts and that a second seed is refused or skipped. The decision-log protection
  test fails if a migration gives back the revoked rights or drops the triggers. Seed data come from the
  deterministic generator (fake data only, a lint rule bans `Math.random`, `Date.now` and `new Date()`
  there). The new CI steps add no new action or token use.
- **A09 logging:** the seed, `db:reset` and `check-seed` print scenario, row counts, host and database
  names, never passwords (the `db:reset` target error prints host, port and database only, not the URL
  with its password). The new adapters log only a date and an area for an invalid data row. The
  Phase 1 redaction of `password_hash` still applies.
- **A10 SSRF:** no outbound HTTP; the weather, events and distance adapters are `simulated` and read the
  seeded database.
- **Frontend changes in the range:** only `eslint-disable-next-line complexity` comments and the
  `isMissing` refactor in the MSW and contracts validation helpers; no new HTML injection path.
- **Outside this phase (one line, made more relevant by Phase 2):** `venzini_owner` is the cluster
  superuser of the `postgres` image (Phase 1 `docker-compose.yml`, `POSTGRES_USER`), which Phase 2's
  decision-log migration acknowledges (`migration.sql:27-28`: it "can still deliberately run ALTER TABLE
  ... DISABLE TRIGGER"); Phase 2 now also runs the seed with it on every first Docker start.
