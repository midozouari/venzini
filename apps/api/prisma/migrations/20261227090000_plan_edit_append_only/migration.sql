-- SEC-P7-02: the edits of a plan are append-only by database rights too (TBL-23, SDD 5.5.5 least privilege). The
-- decision log copies them for good, so the API can read and add them, never change or remove one. The runtime
-- role keeps SELECT and INSERT only, as on "decision_log_entry" and "forecast". The seed, db:reset and the
-- migrations run as the owner and keep their rights.
-- No object names a schema, so the migration also runs in the per-file test schemas (SDD 8.2).
REVOKE UPDATE, DELETE, TRUNCATE ON "plan_edit" FROM venzini_app;
