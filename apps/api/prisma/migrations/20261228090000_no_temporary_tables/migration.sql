-- P8-T1 (backlog, P3-T9): PostgreSQL lets every role create temporary tables. The API never uses them, so
-- venzini_app loses the right (least privilege, SDD 5.5.5). In a migration, so that it also reaches a database
-- that already exists: docker/db/init runs only on a new one.
-- Only when the right is still there: two migrations at the same time (one per test schema) would otherwise change
-- the same row of the server's catalogue.
DO $$
BEGIN
  IF has_database_privilege('public', current_database(), 'TEMPORARY') THEN
    EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
  END IF;
END
$$;
