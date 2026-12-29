#!/usr/bin/env bash
# Venzini test database (P1-T7, SDD 8.2). Runs once, on the first start of an empty data volume, after
# 01-roles.sh. The API tests use venzini_test only, never the dev database; each test file then creates
# its own schema in it. On an existing volume, apps/api/test/support/prepare-test-db.ts creates the same.

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner="$POSTGRES_USER" <<'SQL'
CREATE DATABASE venzini_test OWNER :"owner";
SQL

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" --dbname venzini_test \
  -v owner="$POSTGRES_USER" <<'SQL'
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE TEMPORARY ON DATABASE venzini_test FROM PUBLIC;
GRANT CONNECT ON DATABASE venzini_test TO venzini_app;
-- Every schema the owner creates (one per test file) is readable and writable by venzini_app.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO venzini_app;
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" GRANT USAGE, SELECT ON SEQUENCES TO venzini_app;
SQL
