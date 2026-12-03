# Report notes

Written by scribble, one short factual section per phase, as the source for the report drafters.

## Phase 2 – Database (03 Dec 2026, 342c795)

**Built:**

- P2-T1 to P2-T3: the 26 tables of SDD 5.5 (TBL-01 to TBL-26) in three Prisma migrations (network,
  platform, planning), with CHECK constraints, deferred triggers (tanker capacity, stop order), generated
  IDs (RV/PL/R/S/RK/E sequences) and the BR-30 `resource_day_locked` guard on locked days.
- P2-T4: decision log protection (SDD 5.5.4/5.5.5, ADR-08, NFR-14): `decision_log_append_only` triggers
  refusing UPDATE, DELETE and TRUNCATE for every role, REVOKE from `venzini_app`, and the
  `plan_decided_read_only` trigger on decided plans (SRS DE-15) with only the trip columns writable (FR-79).
- P2-T5 and P2-T6: a deterministic sample data generator for all 26 tables (3-year realistic history with
  documented true rules, `docs/sample-data-rules.md`), scenarios SC-01 to SC-08, and the seed
  (`pnpm seed [--scenario]`, `pnpm db:reset`, Docker seed when empty) with Argon2id hashes of `DEMO_PASSWORD`.
- P2-T7: MOD-DATA without endpoints (SDD 5.2.2, 5.3, 5.6.6): IF-WEATHER, IF-EVENTS and IF-DIST providers
  with simulated adapters, one read-only `ReferenceDataRepository`, and ALG-09 `DistanceMatrixService`
  (in-memory cache, rebuild when a station changes).
- P2-T8: CI database checks (migrate deploy, schema drift, seed and row-count check, second seed refused),
  75 BVA tests on the CHECK constraints, Istanbul coverage gates, ESLint complexity max 10.
- P2-T9: the multi-agent review team (`.claude/agents/`, guard hook, `/phase-review N`) and `docs/stqa-plan.md`.

**Decisions (final):**

- Tank level and reading time are optional together (deviation from SDD TBL-07) so ST017 can show "Data
  unavailable" (ERR-DATA-01).
- `decision_log_entry.correlation_id` is varchar(100) with the safe-ID check, not uuid (deviation from SDD
  TBL-24), so decisions made with client correlation IDs still save.
- Decision log links use ON UPDATE RESTRICT; a changed plan or user ID can never rewrite entries.
- Decided plans are read-only in the database, not only in PlanService; Phase 7's DecisionService must update
  stops before switching the plan to decided, in one transaction.
- The owner role can still disable triggers by DDL (PostgreSQL superuser limit); the rights-and-triggers test
  detects any such change in a migration.
- MVP fixtures stay byte-identical; the new realistic history feeds only the database seed and model work.
- 3 years of sales history instead of 365 days (deviation from FR-74, SDD 8.2) so a model can learn trend and
  yearly seasonality; the 28-day held-back period is unchanged; `truth.csv` is evaluation-only.
- The seed runs as `venzini_owner` in one all-or-nothing transaction, only into an empty database;
  `SEED_ON_START` must be false in any real deployment (shared demo password).
- Coverage gates: statements 80%, branches 70%, plus 80% lines on `src/**/engine/**` (SDD 8.1); MVP functions
  above complexity 10 carry one-line exceptions; the web coverage gate waits until Phase 8.
- Report Parts are not fixed in advance; the drafters are generic and receive the Part when invoked.

**Key numbers:**

- API coverage (Istanbul): statements 88.64%, branches 79.01%, engine lines 100%
  (`docs/reviews/phase-2/phase-review.md`, gate table).
- BVA tests on CHECK constraints: 75 / 75 passed (`docs/reviews/phase-2/phase-review.md`).
- Seed SC-01: 47,222 rows in 26 tables, all matching the generator (`docs/prompt_log.md` Entry 44, PR #2 CI).

**Feeds:** database design (schema, constraints, migrations, decision-log protection), sample data and
seeding (generator, scenarios, data realism for the future forecasting model), backend architecture (data
module, provider interfaces, distance matrix), testing and quality (BVA, gray-box database tests, coverage
and complexity gates, CI checks), and the review process (multi-agent review team, Phase 2 verdict: ready
to merge, 0 blockers, 2 should fix).
