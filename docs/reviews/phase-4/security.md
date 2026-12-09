# Security review – Phase 4

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| firewall | 4 | 09 Dec 2026 | e2e9168 |

| Metric | Value |
| ------ | ----- |
| Findings by severity | High 0 / Medium 0 / Low 0 |
| Secrets found | 0 |

Scope: `git diff 4e04d06...e2e9168` (47 files: the Resources module with API-06, API-07, API-08 and
API-P3, the day lock, contract changes, mock handlers, the parity table and tests). No migration,
Docker, CI, lockfile or dependency file changed in this phase. The SDD PDF could not be rendered in this
environment (no `pdftoppm`); the RBAC check uses `packages/contracts/src/rbac.ts` and the role notes in
`CLAUDE.md` and the controllers, and the role-rights check uses `docs/sdd-deviations.md` (P3-T9).

## Findings

None.

## Checked and found fine

- **A01 access control, RBAC matrix:** every new route has a `@Roles` tag and the guards are global
  (`apps/api/src/auth/auth.module.ts:42-45`: CsrfGuard, SessionGuard, RateLimitGuard, RolesGuard).
  `packages/contracts/src/rbac.ts:15-17,31` gives API-06 and API-P3 to manager and dispatcher, and
  API-07 and API-08 to the dispatcher only. The admin has no access, and the manager cannot change
  resources (D-05, SRS §20). The new routes are added to the route matrix
  (`apps/api/test/support/route-cases.ts:72-90`). The shared parity table
  (`packages/sample-data/src/parity/phase-4.ts`, the `forbidden` and `noCsrf` cases) is run against the
  real API (`apps/api/test/api/mock-parity.e2e-spec.ts`).
- **A01 who may write what:** API-07 writes a new version row with `saved_by = actor.id`
  (`resource.service.ts:98`). API-08 writes only the trip columns, with `trip_updated_by` and
  `trip_updated_at` (`trip.service.ts:554-558`). The decided-plan trigger leaves exactly those columns
  writable (sdd-deviations P4-T4). BR-30 is checked twice: once under the per-day advisory lock
  (`resource.service.ts:84-86`), and again by the database trigger. A trigger refusal becomes 409 only
  when `resource_day_is_locked` confirms it (`resource.service.ts:105`), so other CHECK violations are
  not hidden. Trip state changes lock the row (`FOR UPDATE OF r`, `trip.repository.ts:463-467`), so a
  cancel and a departure sent at the same time cannot both pass.
- **Database roles (SDD 5.5.5):** no migration and no grant change in this phase. The API still runs as
  `venzini_app`. Only tests use the owner connection (`apps/api/test/support/api-suite.ts:38`), for
  gray-box checks.
- **A02 cryptography:** this phase adds no hashing, keys or token handling.
- **A03 injection:** all raw SQL uses Prisma tagged templates or `Prisma.sql` fragments with bound
  parameters. This covers `lockDay` and `isDayLocked` (`apps/api/src/core/prisma/day-lock.ts:34,52-53`),
  plus `lockTrip` and `listForDay` (`trip.repository.ts:464-496`; `routeId`, `day`, `LIMIT` and `OFFSET`
  are all bound). The code uses no `$queryRawUnsafe`, `$executeRawUnsafe` or `Prisma.raw`. The test
  helpers use `pg` with `$1`/`$2` placeholders (`apps/api/test/support/day-lock.ts:27,47-55`;
  `resources-lock.e2e-spec.ts:103`). The `:routeId` path parameter is not checked by a schema, the same
  as the existing `:id` parameters (`stations.controller.ts:78`, `users.controller.ts:69`). It is only
  ever a bound parameter, so it is not an injection risk.
- **Input validation (A04):** `LocalDate` now also rejects impossible calendar days
  (`packages/contracts/src/common.ts:17-19`). `stock_l` has an upper limit at the PostgreSQL integer
  maximum (`resources.ts:53-58`). The cancel reason is trimmed and limited to 200 characters. Strict
  objects reject unknown keys. API-P3 paging is limited by `PageQuery` (up to 200). The lists in a save
  have no length limit, but the JSON body limit (256 KB, `app.setup.ts:52`) caps them. Responses are
  parsed with the contract before they are sent, so no extra columns leak (`resources.controller.ts:344`,
  `trips.controller.ts:614,655`).
- **A04 concurrency and integrity:** each save runs in one transaction under
  `pg_advisory_xact_lock`, which PostgreSQL releases on commit or rollback. API-08 never takes the day
  lock, as SDD 5.10.3 requires.
- **A05 misconfiguration:** the Swagger request examples (`ZodBody` examples, `ApiZodQuery` required
  flags) only change the docs. Swagger is still turned off in production
  (`apps/api/test/api/swagger.e2e-spec.ts` header). The examples use fake IDs only (T-04, D-05, WH-RIV,
  R-09). This phase changes no CORS, port, Docker or default setting.
- **A06 vulnerable components:** no new dependency, and no lockfile change. `packages/sample-data`
  only gains a `./parity` export. The known low Dependabot alert (minimatch, build tools only) is
  already tracked in `docs/backlog.md` for after Phase 4.
- **A07 authentication:** this phase changes no authentication code. The tests log in through the real
  login endpoint with the seeded demo password (`api-suite.ts:63-66`).
- **A08 integrity (migrations, seeds, CI):** this phase changes no migration, seed or workflow.
  `test-app.ts:28` sets `application_name` to the test schema name. It is a test connection label and
  holds no secret.
- **A09 logging:** the request line logs only the route pattern (`logging.module.ts:46-58,135-145`),
  never the route ID, the query, the body or the cancel reason. Unexpected errors (such as `byId`'s
  "No master record") return the generic ERR-SYS-01 text. Details go only to the log
  (`exception.filter.ts:73-77`). For accountability, each resource version stores `saved_by` and
  `saved_at`, and each trip change stores `trip_updated_by` and `trip_updated_at` (FR-13, FR-79).
- **A10 SSRF:** no outbound HTTP, URL fetching or adapter calls in this phase.
- **Secrets:** no password, token, key or connection string in the changed code, tests, docs or mock
  handlers. The tests use `DEMO_PASSWORD` from the existing `route-cases.ts` and the CSRF header
  constant, which is a public marker and not a secret.
- **Unsafe defaults:** no seed or demo option was added or turned on by default. The mock-only demo
  behaviour stays in `apps/web/src/mocks`.
- **Front-end mock handlers:** the handlers only add duplicate-row checks and paging. The cancel reason
  is rendered as React text, and `dangerouslySetInnerHTML` stays banned by the lint rule.
