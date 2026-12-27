# Security review – Phase 7

| Agent    | Phase | Date       | Commit reviewed |
| -------- | ----- | ---------- | --------------- |
| firewall | 7     | 2026-12-27 | 23f9e42         |

Scope: `git diff 167e143...23f9e42` (branch `phase-7-decisions`): the plan edits and limits (API-13, API-14), the
decisions (API-15, API-16), the decision history (API-17, API-18), the plan queue, the `plan_inputs` migration, the
logging change and the contracts. This review comes from reading the code; no test was run and no request was sent.

| Metric               | Value                     |
| -------------------- | ------------------------- |
| Findings by severity | High 0 / Medium 0 / Low 3 |
| Secrets found        | 0                         |

## Findings

### SEC-P7-01 – Re-plans through edits and rejections use the general rate limit, and each one stores a whole plan

- **Severity:** Low
- **Where:** `apps/api/src/edit/edits.controller.ts:19`, `apps/api/src/decision/decisions.controller.ts:29`;
  compare `apps/api/src/routing/plans.controller.ts:21`
- **Evidence:** API-11 carries `@RateLimit('plan')` (6 per minute per user). API-13 with `kind: quantity` and API-15
  with a rejection also run the full calculation, but have only `@Roles(...)`, so the default of 120 per minute
  applies. A successful one also writes a new plan with its `inputs` JSON. The phase plan accepts the limit
  (`docs/phase-7-plan.md:156`), and the queue bounds the calculation: one job per user, 5 waiting, else ERR-API-02
  (`apps/api/src/routing/plan-queue.ts:6,24`).
- **Why it matters:** The queue limits work at the same time, not work over time. One manager account, or a script using
  its session, can keep the only planning worker busy without a break and make the plan tables grow. It needs a
  logged-in manager, hence Low.
- **Suggested fix:** Confirm the accepted risk in `docs/sdd-deviations.md`, or give the re-planning requests their own
  limit, higher than 6 so that normal editing is not blocked. A plain `@RateLimit('plan')` on API-13 would also slow
  down reorders and moves, which do not re-plan.

### SEC-P7-02 – `plan_edit` is append-only by convention, not by database rights

- **Severity:** Low
- **Where:** `apps/api/src/edit/edit.repository.ts:7`;
  `apps/api/prisma/migrations/20261203140000_decision_log_protection/migration.sql:139`
- **Evidence:** SDD 5.5.2 (TBL-23) and the repository comment call the table append-only. The only protection in the
  migrations is the trigger `plan_edit_decided_read_only`, which acts once the plan is decided. No migration revokes
  UPDATE or DELETE on `plan_edit` from `venzini_app`, as is done for `decision_log_entry`.
- **Why it matters:** Phase 7 is the first to write this table, and copies its rows into the permanent decision log as the
  manager's edits (`inForce`). Before the decision, a future bug or an injection in the API could change or remove an
  edit, and the log would then keep the wrong history for good. The code today only inserts and reads (lines 25 and
  63), and SDD 5.5.4 requires database protection only for the decision log, hence Low.
- **Suggested fix:** `REVOKE UPDATE, DELETE, TRUNCATE ON plan_edit FROM venzini_app` in a new migration, and extend the
  role test. First check that no job or test helper needs these rights as `venzini_app`.

### SEC-P7-03 – New text inputs without a maximum length

- **Severity:** Low
- **Where:** `packages/contracts/src/plans.ts:265,271,272,278,279,297`, `packages/contracts/src/decisions.ts:26,27`
- **Evidence:** `stop_id`, `to_route_id`, `fuel_type_id` and the two fields of `LimitsQuery` are `z.string().min(1)`;
  the `station` and `user` filters have no `.max()`. SDD 6.1.3 says strings have maximum lengths. The neighbouring
  `note` (500) and `q` (80) have one.
- **Why it matters:** The effect is small: the body limit is 256 KB, the edit IDs are only compared in memory and the
  filters are bound SQL values. It is a missing layer of defence, not a hole.
- **Suggested fix:** One shared ID schema in `common.ts` with a short maximum (the ID columns are `varchar(16)`), used by
  these fields. Keep the present answer for an unknown but well-formed ID.

## Checked and found fine

- **A01 Broken access control:** API-13 to API-16 are manager only, API-17 and API-18 are for all three roles, as in SDD
  6.1.1 (`packages/contracts/src/rbac.ts`). Every new route carries `@Roles`; the global guards refuse by default. The
  full entry, note and driver names included, is readable by all roles because SDD 5.6.5 says so.
- **Roles and database rights:** apart from SEC-P7-02, nothing is loosened. The new migration adds two columns to `plan`
  and changes no grant or trigger. The log keeps its trigger and `REVOKE`; the API has no route that changes an entry,
  and the repository only appends, lists and gets.
- **A02 Cryptographic failures:** no change to password hashing, tokens or cookies.
- **A03 Injection:** no `queryRawUnsafe`, `executeRawUnsafe`, `Prisma.raw`, `eval` or shell command in `apps/api/src`. The
  history filters are `Prisma.sql` fragments with bound values; the search uses `strpos`, so `%` and `_` are plain
  text; the type filter comes from a fixed map. NUL characters are refused in `note`, `q`, `station` and path IDs.
- **A04 Insecure design:** the day lock, the row lock and `expected_version` guard each write; the decision, its log
  entries and the resource lock share one transaction. The overload check runs again inside it.
- **A05 Security misconfiguration and insecure defaults:** no change to Docker, CORS, Swagger or the environment example,
  and no new option.
- **A06 Vulnerable components:** no new or updated dependency; `pnpm-lock.yaml` is unchanged.
- **A07 Authentication failures:** login and sessions are unchanged. The author of an edit or decision is taken from the
  session, never from the body.
- **A08 Integrity:** snapshots are parsed by strict schemas before they are stored and when they are read. CI, the guard
  hook and `.gitleaksignore` are unchanged.
- **A09 Logging:** PostgreSQL's "Failing row contains" detail is now redacted (`logging.module.ts:45`), and a test covers
  failed log writes. The cause of an error goes to the log only, never to the client.
- **Correlation ID in the log:** the caller may choose it (`correlation.ts:10`), and it is now stored for good. The format
  check stops log injection, and user, time and plan come from the server. This is a recorded deviation
  (`docs/sdd-deviations.md:10`), so it is not a finding.
- **A10 SSRF:** the API makes no outgoing request.
- **Secrets:** a pattern search (connection strings, private keys, tokens, passwords) of the API source and tests, the
  packages, the web source and the main docs found only clearly fake values, such as `test-demo-password`,
  `new-account-password` and `test-only-jwt-secret-32-chars-xx`.
- **Earlier findings:** SEC-P6-01 (NUL in an ID) and SEC-P6-02 (`%FF`) are fixed, as is the queue part of SEC-P6-03.
- `pnpm lint` and `pnpm typecheck` pass.

## Not checked

- The tests, a running application, and gitleaks: outside the read-only commands of this agent.
- The secret search used patterns on the files at head, not on each commit of the branch.
- Not read in full: the engine internals, `rejection.ts`, `stored-result.ts`, `planning-problem.ts`, most of the web and
  mock changes and most new tests.
- Whether other database error shapes, beyond the one now redacted, can carry a name or a note into the logs.
- Still open from Phase 6, for Phase 8: the database query timeout (SEC-P6-03), the worker memory limit (SEC-P6-04) and
  NUL characters in the older free-text fields (SEC-P6-05).
