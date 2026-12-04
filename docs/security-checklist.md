# Security checklist (Phase 3: Auth + Admin)

The 27 security checks of the approved Phase 3 design, with their status, the task that delivers them and
how each one is verified. Updated in every Phase 3 task; reviewed at the end of the milestone (item 27).
Sources: SDD 6.1 (security), 5.6.1 (common API rules) and 6.1.4 (OWASP Top 10 baseline).

**Status:** `done` = built and verified · `planned` = assigned to a later task · `N/A` = does not apply to
Venzini (reason given).

Last updated: P3-T4 (04 Dec 2026).

## Checklist

| #   | Item                                                                                                   | Status  | Task                     | How it is verified                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------ | ------- | ------------------------ | ---------------------------------------------------------------------------------------------------- |
| 1   | Authentication: password rules (≥ 10 characters), lockout after 5 failures in 15 min for 15 min, server-side session | done    | P3-T2, P3-T3, P3-T4      | P3-T2 done: password rule 10 to 200 characters (`PasswordHasher.checkPolicy`, ERR-VAL-02) and `LockoutPolicy` (5 failures in 15 min lock for 15 min, ERR-AUTH-03 with `details.retry_after_min`; a success resets; unknown logins lock too), with BVA, equivalence and state-transition tests (`src/auth/*.spec.ts`) and the PostgreSQL test `auth-credentials.e2e-spec.ts`. P3-T3 done: the server-side session starts at login (`SessionService`): one `session` row (TBL-02) per login, and a JWT (HS256, `JWT_SECRET` of at least 32 characters from the config schema) holding only `sub`, `role` and `sid` plus `iat`/`exp`, 12 hours at most. A refused login starts no session (decision table, gray box: `auth-login.e2e-spec.ts`, `session.service.spec.ts`). P3-T4 done: a global `SessionGuard` checks every request except `@Public()` ones (login, health): the JWT verified with the algorithm pinned to HS256 (alg none and others refused) and its 12 h expiry, then the session row (unknown, revoked, another user's, a deactivated account, or idle for `SESSION_IDLE_MIN` minutes or more → 401 ERR-AUTH-05); `last_seen_at` written at most once a minute. **Accepted (P3-T4):** because of that, the stored time can be up to 59 s behind the last request, so a session can end up to 59 s before a full `SESSION_IDLE_MIN` of real inactivity (for example requests at 0:00 and 0:59, then refused at 30:00). This errs on the safe side; a test documents it. Logout (API-02) revokes the row and clears the cookie, so the token stops working at once. State-transition, boundary-value (idle 29:59/30:00, touch 59/60 s, 12 h) and tampering tests (`auth-session.e2e-spec.ts`, `session.service.spec.ts`) |
| 2   | API keys server-side only                                                                              | done    | by design (`.env`)       | gitleaks in CI on every pull request (P3-T1)                                                         |
| 3   | Database access locked: default-deny role guard (adapted from "owner-only rows" to role-based access, SDD 6.1.1) plus database roles | planned | P3-T4 (session), P3-T5, P3-T9 | P3-T4: authentication is default-on, so every endpoint not marked `@Public()` refuses a request without a valid session (401 ERR-AUTH-05). The role guard (`@Roles`, default deny, 403 ERR-AUTH-04) and the RBAC matrix test (TC-SEC-01): P3-T5; database roles: P3-T9 |
| 4   | HTTPS (TLS 1.2+)                                                                                       | planned | Phase 8 (P8-T3, nginx)   | Request test against the deployed stack                                                              |
| 5   | Argon2id password hashing, salted                                                                      | done    | P3-T2 (seed already used it) | `PasswordHasher`: Argon2id, 19 MiB, 2 iterations, parallelism 1 (shared `PASSWORD_HASH_OPTIONS` with the seed); a new random 16-byte salt per hash, stored in the PHC string: the same password hashed twice gives two different hashes with different salts, and both verify (`password-hasher.spec.ts`). TC-SEC-02 (gray box): after the seed no text, varchar or JSON column of any table contains the demo password, and every hash has its own salt (`auth-credentials.e2e-spec.ts`) |
| 6   | Server-side validation (Zod on every request)                                                          | done    | continuous               | Checked on every new endpoint (API tests)                                                            |
| 7   | XSS: React escaping, lint ban on `dangerouslySetInnerHTML`, CSP                                        | planned | P3-T1 (lint), P3-T5 (CSP), P3-T9 and P8 (ZAP) | Lint: done in P3-T1 (`react/no-danger` as error, proved by `packages/config/eslint.config.test.mjs`); CSP and ZAP pending |
| 8   | Security log (OBS-L3) and an alert on failed-login patterns                                            | planned | P3-T5                    | API tests. **Must include (agreed in P3-T2):** every login attempt refused because of a lock (ERR-AUTH-03) is written to the security log, because since P3-T2 those attempts are not stored in `login_attempt` (the lock is replayed from it) |
| 9   | Admin routes admin-only                                                                                | planned | P3-T5, P3-T6             | RBAC matrix test. P3-T4: `GET /me` returns the pages and controls of each role from the contracts' matrix (`ROLE_PAGES`, `ROLE_CAN`), tested per role; the server-side role check itself is P3-T5 |
| 10  | Parameterized queries (Prisma; raw SQL only as tagged templates)                                       | done    | Phase 2                  | Code review (SDD 6.1.3)                                                                              |
| 11  | Secrets in environment variables only (no `NEXT_PUBLIC_` in this stack)                                | done    | by design                | gitleaks in CI (P3-T1)                                                                               |
| 12  | Rate limiting: login 10/min per IP, plan generation 6/min per user, others 120/min per user, 429      | planned | P3-T3 (done), P3-T5      | P3-T3 done: login 10 per minute per IP (`@nestjs/throttler` on API-01 only, counted before validation), the 11th request gets 429 ERR-API-02 (boundary values 10th/11th, `auth-login.e2e-spec.ts`). **The counts are kept in memory**: right for the single API instance of v1, but running several API instances would need a shared store (for example Redis), or each instance would allow 10 per minute on its own. The client IP is the socket address until nginx and `trust proxy` arrive (P8-T3). Plan generation 6/min and others 120/min per user: P3-T5 |
| 13  | CORS off: cross-origin requests refused (web and API share one origin, SDD 6.1.4)                      | planned | P3-T5                    | API test                                                                                             |
| 14  | Security headers: Helmet and CSP; HSTS with HTTPS in Phase 8                                           | planned | P3-T5 (HSTS: Phase 8)    | API tests and ZAP                                                                                    |
| 15  | Secure cookies: HttpOnly, Secure, SameSite=Strict, Path=/api                                           | done    | P3-T3                    | `vz_session` set at login with HttpOnly, Secure, SameSite=Strict, Path=/api and Max-Age 12 h (same as the JWT); the token is never in the response body. Gray box (`auth-login.e2e-spec.ts`): every flag present, no token or password in the body or in any log line |
| 16  | CSRF: SameSite=Strict plus the `X-Requested-With: venzini` header, 403 ERR-AUTH-06                     | planned | P3-T5                    | API tests                                                                                            |
| 17  | Reset links                                                                                            | N/A     | –                        | No self-service reset in v1; only the admin sets passwords (API-04)                                  |
| 18  | Upload limits                                                                                          | N/A     | –                        | Venzini has no uploads                                                                               |
| 19  | Verify prices                                                                                          | N/A     | –                        | Venzini sets no prices (SRS §20)                                                                     |
| 20  | Debug off: no stack traces in errors, Swagger only in development                                     | done    | Phase 1                  | Test in P3-T9                                                                                        |
| 21  | Update dependencies: pnpm audit, Snyk, Dependabot                                                      | done    | P3-T1                    | CI `Security` job: `pnpm audit --audit-level high` (0 high / critical); Snyk dependency and code scans (high); `.github/dependabot.yml` (weekly, grouped) |
| 22  | Remove unused packages                                                                                 | done    | P3-T1                    | CI `Security` job: `pnpm knip` fails on unused, unlisted or unresolved dependencies                  |
| 23  | Exposed files (`/.env`, `/.git/config`, source maps) blocked                                           | planned | Phase 8 (P8-T3)          | Request test                                                                                         |
| 24  | Git history scan                                                                                       | done    | P3-T1                    | gitleaks v8.30.1 full-history scan on 03 Dec 2026: 44 commits, **0 leaks**; CI scans every pull request's commits and the full history on pushes to `main` |
| 25  | Revoke leaked keys                                                                                     | N/A     | –                        | Only needed if a scan finds a leak; the item 24 scan found none                                      |
| 26  | Full security review: firewall agent and ZAP full scan                                                 | planned | Phase 8 (P8-T6)          | `docs/reviews/`, ZAP report                                                                          |
| 27  | Test and report (fixed / open / verified)                                                              | planned | Phase 8 (P8-T6)          | This file, kept up to date from P3-T1                                                                |

## Dependency overrides

`pnpm audit` found 1 critical, 1 high and 2 moderate vulnerabilities on 03 Dec 2026, all in transitive
dependencies. The first Snyk dependency scan (CI on pull request #5) found one more critical issue that
`pnpm audit` does not report, in `mysql2`. Prisma 7.10.1 (the latest stable release) still pins all three
vulnerable versions, so three `overrides` in `pnpm-workspace.yaml` force the patched ones. **Remove each
override once Prisma ships the fixed version**: Dependabot, `pnpm audit` or Snyk show it when the override is
no longer needed.

| Package       | Vulnerability                                     | Severity | Path                                                  | Override                    | Why                                                         |
| ------------- | ------------------------------------------------- | -------- | ----------------------------------------------------- | --------------------------- | ----------------------------------------------------------- |
| `cross-spawn` | GHSA-ghv9-86vm-4v8m: command injection on Windows when spawning batch files | critical | `prisma` › `@prisma/dev` › `foreground-child` › `cross-spawn` | `cross-spawn@<7.1.0` → `^7.1.2` | Patched in 7.1.0; same major, so `foreground-child`'s `^7.0.6` range still holds |
| `effect`      | GHSA-7589-6fvf-x4pw: ReDoS in `Schema.TemplateLiteral` | high     | `prisma` › `@prisma/config` › `effect`                | `effect@<3.22.1` → `^3.22.6`    | Patched in 3.22.1; `@prisma/config` pins exactly 3.20.0     |
| `mysql2`      | SNYK-JS-MYSQL2-23188839: SQL injection (Snyk only; not in `pnpm audit`) | critical | `prisma` › `mysql2` | `mysql2@<3.25.0` → `^3.26.1` | Patched in 3.25.0; `prisma` pins exactly 3.24.4. Venzini uses PostgreSQL and never imports `mysql2` (a driver bundled with the Prisma CLI), so the real risk is low, but the gate fails on it |

No override for `minimatch` (GHSA-c859-jr93-m5j4 and GHSA-g3hv-75wg-m249, moderate): `typescript-eslint`
8.72.1 required `minimatch ^10.2.2`, which does not accept the patched 11.x. Instead `typescript-eslint` was
updated to 8.74.0, which itself requires `minimatch ^11.0.1` (now 11.0.9). After these changes `pnpm audit`
reports no known vulnerabilities.

## Scanners

| Scanner        | Where                                   | Fails on                                    | Result on 03 Dec 2026 (P3-T1)                                   |
| -------------- | --------------------------------------- | ------------------------------------------- | --------------------------------------------------------------- |
| gitleaks       | CI `Security` job                        | any secret                                  | Full history: 0 leaks                                           |
| pnpm audit     | CI `Security` job                        | high or critical                            | 0 vulnerabilities (after the overrides above)                   |
| Snyk (deps)    | CI `Security` job, needs `SNYK_TOKEN`    | high or critical                            | First run (PR #5): 1 critical, `mysql2` (fixed by the override above) |
| Snyk Code      | CI `Security` job, needs `SNYK_TOKEN`    | high                                        | 0 high (PR #5, after Snyk Code was enabled)                      |
| knip           | CI `Security` job                        | unused, unlisted or unresolved dependencies | 0 issues                                                        |
| ESLint         | CI `Web` and `API` jobs                  | `react/no-danger` (and every other error)   | 0 errors                                                        |
| Dependabot     | GitHub, weekly                           | opens pull requests                         | Configured in `.github/dependabot.yml`                          |
| SonarQube      | SonarQube Cloud (public repo), agreed  | –                                           | Set up in P3-T9                                                  |

knip ignores two dependencies in `apps/api` (see `knip.jsonc`): `@prisma/client` (used by the generated
client in the git-ignored `src/generated/prisma`) and `@nestjs/schematics` (the `nest generate` collection,
installed with `@nestjs/cli`).
