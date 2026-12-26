-- P7 Build 1: what a plan was calculated from, and what the manager fixed or rejected for its day
-- (docs/phase-7-plan.md, section 2). Only additions, so the plans already stored stay valid. The P2-T4 triggers
-- and the rights do not change: they compare whole rows, so both columns of a decided plan are read-only too.
-- No object names a schema, so the migration also runs in the per-file test schemas (SDD 8.2), the dev
-- database and the Docker migrate service.

-- The routing problem of the engine (plan-inputs.ts, PlanInputs), so an edit is checked and compared with the
-- values of the plan, never with today's. NULL for the plans made before this migration: they cannot be edited.
ALTER TABLE "plan" ADD COLUMN "inputs" JSONB;

-- Fixed litres and rejected stations (plan-inputs.ts, PlanConstraints); '{}' means none.
ALTER TABLE "plan" ADD COLUMN "constraints" JSONB NOT NULL DEFAULT '{}';
