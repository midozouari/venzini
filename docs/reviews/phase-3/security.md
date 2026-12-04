# Security review – Phase 3

| Agent    | Phase | Date        | Commit reviewed |
| -------- | ----- | ----------- | --------------- |
| firewall | 3     | 04 Dec 2026 | bee9f9a         |

| Metric               | Value                |
| -------------------- | -------------------- |
| Findings by severity | High 0 / Medium 0 / Low 3 |
| Secrets found        | 0                    |

Scope: `git diff 4ae39e9...bee9f9a` (auth, sessions, CSRF, rate limits, RBAC guards, admin users and
stations, security headers, CI security jobs, ZAP, Sonar, one migration) and the code it touches.

## Findings

### SEC-P3-01 – A placeholder JWT_SECRET is accepted

- **Severity:** Low
- **Where:** `apps/api/src/core/config/config.schema.ts:73-77`, `.env.example:40`, `docker-compose.yml:82`
- **Evidence:** `JWT_SECRET` only has to be at least 32 characters. The `.env.example` value
  `change-me-jwt-secret-at-least-32-characters` is 42 characters, so it passes. The seed already refuses a
  `change-me` `DEMO_PASSWORD` (`apps/api/prisma/seed-core.ts:54`), but the config does not do the same for
  the signing key.
- **Why it matters:** OWASP A02/A05. Someone who copies `.env.example` unchanged runs production with a
  publicly known HS256 key. Impact is limited because a token is also checked against a `session` row
  (random `sid` UUID, same user, not revoked, SessionService line 124-131), so a forged token still needs a
  live session ID. It is still a weak default.
- **Suggested fix:** In production, refuse a `JWT_SECRET` that starts with `change-me` (same rule as the
  seed), with a message that names the rule and not the value.

### SEC-P3-02 – Demo seed is on by default now that login is real

- **Severity:** Low
- **Where:** `docker-compose.yml:50`, `apps/api/docker-migrate.sh:17`, `.env.example:54`
- **Evidence:** `SEED_ON_START: ${SEED_ON_START:-true}` and `if [ "${SEED_ON_START:-true}" = "true" ]`.
  The seed creates `sara.m`, `karim.b` and `nadia.a` (admin) with the shared `DEMO_PASSWORD`.
- **Why it matters:** OWASP A05 (insecure default). Before Phase 3 these accounts could not log in. Now a
  deployment that forgets `SEED_ON_START=false` has a working admin account with a shared password. The
  risk is reduced because `DEMO_PASSWORD` is required, must be 10+ characters and cannot be the placeholder,
  and a warning comment exists in all three files. The seed only runs on an empty database.
- **Suggested fix:** Default to `false` in compose and the script, and set `true` only in the dev `.env`
  example. Or print a loud warning when the seed runs with `NODE_ENV=production`. Check SDD 5.11.2 first,
  because it names this option.

### SEC-P3-03 – CI actions and images are pinned by tag, not by digest

- **Severity:** Low
- **Where:** `.github/workflows/ci.yml:35,44,115`, `.github/workflows/zap.yml:49,67,184`
- **Evidence:** `actions/checkout@v7.0.1`, `SonarSource/sonarqube-scan-action@v8.5.1`,
  `zricethezav/gitleaks:v8.30.1`, `ghcr.io/zaproxy/zaproxy:2.17.1`, `npx --yes snyk@1.1309.0`. Versions are
  exact, but a tag can be moved.
- **Why it matters:** OWASP A08. A moved tag on a third-party action runs new code with the job's
  `SONAR_TOKEN` and `SNYK_TOKEN`. Dependabot (added in this phase) already watches `github-actions`, so a
  SHA pin is easy to keep current. Workflow permissions are least privilege (`contents: read`).
- **Suggested fix:** Pin third-party actions (Sonar, pnpm, upload-artifact, cache) and the two Docker images
  to commit SHAs or digests, with the version in a comment, and let Dependabot update them.

## Checked and found fine

- **A01 Access control and RBAC (SDD 6.1.1):** three global guards in order (CSRF, Session, Rate limit,
  Roles last). `RolesGuard` denies a route that has no `@Roles` (`roles.guard.ts:12-15`). API-04 is admin only
  and API-05 manager and admin, as `ENDPOINT_ACCESS` says. A refusal writes `access.forbidden`. There is no
  delete on users or stations. The last-active-admin and self-deactivation rules (ERR-VAL-07) run inside an
  advisory-locked transaction, so two admins cannot race past them. Route-matrix and guard tests cover this
  (`security-matrix`, `security-guards`).
- **Database roles (SDD 5.5.5):** the new migration revokes all rights on `_prisma_migrations` from
  `venzini_app`, so the runtime role cannot fake or erase the migration history. `database-roles.e2e-spec.ts`
  covers it. The compose `api` service gets only `venzini_app` credentials, and only `migrate` gets the owner
  password.
- **A02 Cryptography:** Argon2id with 19 MiB, 2 iterations, parallelism 1, a new salt per hash, and a dummy
  verify for unknown logins (timing). The hash is never selected by the user repository (`PUBLIC_FIELDS`).
  The session JWT is HS256 only (`algorithms: ['HS256']`, so `alg: none` is refused), carries only
  sub, sid and role, lives 12 h, and `iat`/`exp` are required. The cookie is HttpOnly, Secure,
  SameSite=Strict, Path `/api`, and the token is never in the body.
- **A03 Injection:** the only raw SQL is `pg_advisory_xact_lock(${KEY}::bigint)` with a constant and bound
  parameter, plus `SELECT 1`. No `$queryRawUnsafe`, no `child_process`. Bodies and queries go through Zod
  (`ZodBody`, `ZodQuery`), and a user ID that is not a GUID is "not found" before reaching a uuid column.
- **A04 Insecure design:** lockout (5 failures in 15 minutes) also applies to unknown logins, so lock state
  does not reveal which logins exist. A deactivated account is revealed only after the right password. A
  login and every refused session return one generic 401. Every session refusal reason goes only to the log.
  Note: the lockout is per login, so an attacker can lock a known account; this is the SRS NFR-21 design and
  is reduced by the 10 per minute per IP login limit.
- **A05 Misconfiguration:** helmet with a strict CSP (relaxed only for the Swagger UI path and only outside
  production), nosniff, frame deny, no referrer, `x-powered-by` off, CORS off, JSON body limit 256 KB (413).
  Swagger is off in production. HSTS is deliberately off until HTTPS (Phase 8). Compose publishes no host
  ports in the base file. `trust proxy` is off, so `req.ip` is the direct peer, which is correct until the
  nginx proxy (P8-T3); at that point the rate limit and lockout alerts need it set (already noted in the
  guard's comment).
- **A06 Components:** new dependencies are pinned exactly (`@nestjs/throttler 6.8.0`, `helmet 8.3.0`,
  `jose 6.2.19`, `@node-rs/argon2 2.2.2`). `pnpm audit --audit-level high`, Snyk (when the token is set),
  knip and Dependabot (weekly, grouped, majors separate) were added. The pnpm overrides force patched
  `cross-spawn`, `effect` and `mysql2`, each with an advisory ID. No network scan was run in this review.
- **A07 Authentication:** logout revokes the session row, so the token stops at once. Deactivation, role
  change and password reset revoke all of the user's sessions. The token role must match the account role.
  The idle limit (1 to 120 min) and the 12 h cap are enforced on every request, and `last_seen_at` is
  written at most once a minute.
- **A08 Integrity:** the migration is forward-only and small. CI uses `--frozen-lockfile`. The ZAP workflow
  has `contents: read`, no `pull_request_target`, and no secrets, and its admin mode runs only on schedule or
  manual dispatch.
- **A09 Logging:** `SecurityLog` keeps an allow-list of fields (`safeFields`), so a password, token, cookie,
  session ID or typed login cannot be logged; an unknown login is only `known_login: false`. The OBS-L4 log
  has its own allow-list and shows a password change only as `password_changed: true`. The request line takes
  `user_id` and role from a symbol-keyed property, never the session ID. The alert state keeps the lowercased
  typed login in memory only, never logged. Tests assert that no password or token appears in logs.
- **A10 SSRF:** no outbound HTTP from user input was added. The only outside origin is the OSM tile server,
  allowed in the CSP image policy.
- **Secrets:** no real secret in the diff. CI and ZAP use obviously fake values (`ci-owner-password`,
  `ci-app-password`, `ci-demo-password-only`, `ci-only-jwt-secret-never-used-elsewhere`), tests use
  `test-demo-password`, and unit tests use `app-secret-123`. All are throwaway. `.gitleaksignore` holds one
  exact fingerprint with a reason (a fake test password that was later changed). The ZAP admin cookie is
  masked with `::add-mask::` and not written to a file. `.env.example` has only placeholders.
- **Unsafe logging and insecure defaults (other):** the session cookie `secure: true` is unconditional, so
  there is no insecure dev switch. Rate limits are never raised for tests (the ZAP admin scan is slowed
  instead). No debug option is on by default apart from SEED_ON_START (SEC-P3-02).
