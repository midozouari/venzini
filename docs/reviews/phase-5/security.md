# Security review – Phase 5

| Agent | Phase | Date | Commit reviewed |
| ----- | ----- | ---- | --------------- |
| firewall | 5 | 23 Dec 2026 | b5083b9 |

| Metric | Value |
| ------ | ----- |
| Findings by severity | High 0 / Medium 0 / Low 2 |
| Secrets found | 0 |

Scope: `git diff 97d7008...b5083b9` (111 files), plus the code it calls (RolesGuard, rate limit guard,
exception filter, `ZodQuery`, `LocalDate`). Sources: SDD 5.5.5, 5.6.1, 5.6.4, 6.1.1, 6.1.3 read from
`build/pdf-text/sdd.txt`.

Note on the task: the task calls API-19 a "risk/stockout endpoint". In SDD 5.6.4 (and `rbac.ts`) API-19 is
`GET /forecasts/totals` (FR-85); the stockout calculation (`packages/contracts/src/stockout.ts`) has no
endpoint of its own and is used by API-09 and the API-10 tank level factor. API-19 is reviewed as the
totals endpoint. (The SDD 5.6 summary table in the PDF text also shows API-19 next to
`GET /decisions/{id}`; that is a column misalignment of the PDF text, 5.6.4 and 6.1.1 are clear.)

## Findings

### SEC-P5-01 – Stored forecasts grow with no purge and are written by GET requests

- **Severity:** Low
- **Where:** `apps/api/src/forecast/forecast.service.ts:337`, `apps/api/prisma/migrations/20261223090000_forecast_api/migration.sql:27`
- **Evidence:** every API-10, API-19 and API-09 call that finds no row for its inputs runs the engine and
  stores the result: `await this.forecasts.insert(fresh);`. API-10 accepts any `ref_date` from the latest
  sales date back 364 days (`REF_DATE_MAX_DAYS_BACK = 364`, line 35), so one manager can create up to
  365 reference dates × every tank of the fuel (similar stations are loaded too, but only the asked tank is
  stored), and a new set whenever the inputs (`input_version`) change. The migration removes DELETE from
  `venzini_app` and the SDD 5.5.5 daily purge ("Forecast rows not used by any plan: 30 days") is not
  built (`docs/backlog.md:167`).
- **Why it matters:** OWASP A04 / resource consumption. The growth is bounded (date window, a small number
  of tanks, deterministic inputs, the global 120 requests/min per user limit of SDD 5.6.1 applies through
  `RateLimitGuard`, manager-only route) so this is not exploitable for a real outage, but until the purge
  exists nothing ever removes a row, and each new reference date also costs one engine run of CPU in the
  request.
- **Suggested fix:** build the SDD 5.5.5 purge as planned in the backlog (owner-role job or a narrow
  `SECURITY DEFINER` function), and consider a smaller back-date window for API-10 if one year is not
  needed by any screen.

### SEC-P5-02 – A one-station warehouse total equals that station's forecast for a dispatcher

- **Severity:** Low
- **Where:** `apps/api/src/forecast/forecast-totals.ts:65`, `apps/api/src/forecast/forecast.service.ts:180`
- **Evidence:** at warehouse level each group is the sum of the stations served by that warehouse
  (`members.filter((m) => m.servingWarehouseId === w)`), with no minimum group size. When a warehouse serves
  only one active station with a tank of the asked fuel, the group's `total_l`, `band_low`, `band_high` and
  `uncertain_share_pct` are that one station's forecast, and the dispatcher may request exactly that group
  with `warehouse=`. The station's ID is not in the answer (correctly hidden, `excluded: []`), but it can
  be inferred from the network screen data a dispatcher already has.
- **Why it matters:** SDD 5.6.4 / D-17: "The dispatcher response never contains station-level values."
  In the seed this does not happen (6, 7 and 7 stations per warehouse, `packages/sample-data/fixtures/stations.json`),
  so the risk is only for future master data (an admin can create stations and warehouses). Low impact:
  it is internal forecast data, not personal data.
- **Suggested fix:** decide with the user whether D-17 needs a minimum group size; if so, for a dispatcher
  fold groups with fewer than 2 stations into an "other" group or drop them and count them like
  `excluded_count`. Otherwise record it as accepted in `docs/sdd-deviations.md`.

## Checked and found fine

- A01 roles (SDD 6.1.1): `rbac.ts` maps API-09 and API-10 to manager only and API-19 to manager and
  dispatcher, matching the matrix; the controllers use `@Roles('API-09'|'API-10'|'API-19')` behind the
  global default-deny guard; `route-cases.ts` adds the three routes to the TC-SEC-01 every-role matrix.
  The admin gets 403 on all three.
- API-19 for a dispatcher (D-17): `level=network` is refused with 403 ERR-AUTH-04 in the controller and
  logged as `access.forbidden` (user ID, role, method, route only); at warehouse level `stationLevel: false`
  removes the null "unserved stations" group and empties `excluded` while keeping `excluded_count`
  (`forecast.service.ts:204`, `forecast-totals.ts:72`); `forecast-totals.e2e-spec.ts:221` checks no
  `ST0xx` appears in a dispatcher answer. The response is `ForecastTotals.parse`d, so no extra field
  leaks. The web `TotalsView` uses `excluded_count` and names no station. See SEC-P5-02 for the one gap.
- Input validation: `station`, `fuel`, `warehouse` use `QueryId` (`^[A-Z0-9-]{2,12}$`); `ref_date` and
  `day` use `LocalDate` (format plus real calendar day); `level` is an enum. `ref_date` is further limited
  to latest − 364 … latest with 400 ERR-VAL-02 (`referenceDate`, `forecast.service.ts:355`). `warehouse`
  with `level=network` is 400. API-09 `day` has no range but only selects read-only rows (resource
  version, plan status) and stores nothing.
- Leaked data in errors: unknown and inactive station, unknown fuel and unknown or inactive warehouse all
  give the same 404 ERR-API-01 (no enumeration difference); unexpected errors (e.g. "Forecast … was not
  stored") become the generic 500 ERR-SYS-01 with details only in the log (`exception.filter.ts:73`).
  Responses of all three endpoints are parsed by their Zod schema, which strips unknown keys.
- A03 injection: all new queries use Prisma's typed API (`findMany`, `createMany`, `aggregate`,
  `findUnique`) with parameters; no `$queryRaw`, `$executeRaw`, shell or `child_process` in the new
  code. String-built SQL appears only in tests (`check-constraints-bva.e2e-spec.ts`,
  `planning-schema.e2e-spec.ts`, `forecast-migration.e2e-spec.ts`) with constant test data, not
  reachable from a request.
- Database rights on `forecast` (SDD 5.5.5 least privilege): the migration revokes UPDATE, DELETE and
  TRUNCATE from `venzini_app`, leaving SELECT and INSERT; the inserts use `skipDuplicates`
  (ON CONFLICT DO NOTHING), which needs no UPDATE right. `database-roles.e2e-spec.ts` now asserts the
  exact rights (forecast: SELECT, INSERT) and that UPDATE, DELETE and TRUNCATE on `forecast` are refused.
  The migration names no schema and is run by the owner role. The new CHECK
  `forecast_uncertain_reason_check` is `NOT VALID` only for old MVP rows; new rows are checked.
- Rate limiting / overload: the global `RateLimitGuard` (120/min per user, SDD 5.6.1) covers the new
  routes; forecasts are reused per input (NFR-13), API-09 and API-19 make forecasts in bulk with a fixed
  number of queries per fuel. Storage growth: see SEC-P5-01.
- A02 / A07 authentication and crypto: no change to sessions, passwords or tokens in this phase.
- A05 misconfiguration: no change to Docker, CORS, Swagger or config; the new `perf` Vitest project only
  loads with `--mode perf`, never in CI's test or coverage runs.
- A06 components: `apps/api/package.json` only adds scripts; no new dependency.
- A08 integrity: the CI change only renames a step; `coverage-summary.mjs` reads local JSON and writes the
  step summary; migration and seed are consistent (`sample-data` fills `uncertain_reason`, checked by
  `dataset.test.ts:235`).
- A09 logging: no new logger or `console` calls in `src/forecast`, `src/risk` or the backtest and AI
  evaluation code; the only new security log is the D-17 refusal with no personal data beyond user ID
  and role. The perf scripts print timings only.
- A10 SSRF: no outbound request; weather and events come from the existing fake providers.
- Secrets: none. The only credential in the diff is the documented fake demo password `venzini-demo`
  (via `DEMO_PASSWORD` in the perf tests and in `ForecastPage.test.tsx`), which is an obviously fake
  mock-only value (CLAUDE.md). No connection string, token or key in code, tests or docs.
- Insecure defaults: no new seed or demo flag; `ref_date` defaults to the latest sales date, `day` to the
  next day, both harmless.
