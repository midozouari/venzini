-- P6-T5 what a plan must show and could not work out again later (docs/phase-6-api-plan.md, section 5).
-- Only additions, each with a default, so the plans already stored stay valid. The P2-T4 triggers and the
-- rights do not change: adding a column writes no row, and the triggers compare whole rows, so the new
-- columns of a decided plan are read-only too. No object names a schema, so the migration also runs in the
-- per-file test schemas (SDD 8.2), the dev database and the Docker migrate service.

-- What was missing or replaced: codes and values (contracts PlanNotes); '{}' means nothing was noted.
ALTER TABLE "plan" ADD COLUMN "notes" JSONB NOT NULL DEFAULT '{}';

-- The km and minutes of each leg, the return included; '[]' for routes stored before this migration.
ALTER TABLE "route" ADD COLUMN "segments" JSONB NOT NULL DEFAULT '[]';

-- Whole minutes waited before the delivery window opens (Eq. 20).
ALTER TABLE "stop" ADD COLUMN "wait_min" INTEGER NOT NULL DEFAULT 0
  CONSTRAINT "stop_wait_min_check" CHECK ("wait_min" >= 0);
