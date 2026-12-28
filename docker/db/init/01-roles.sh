#!/usr/bin/env bash
# Venzini database roles (SDD 5.5.5, 5.11.4). Runs once, on the first start of an empty data volume.
# - venzini_owner (POSTGRES_USER) owns the database and the public schema; used only for migrations.
# - venzini_app is the API's runtime role: read/write on tables, no right to change the schema.
# The decision-log protection (INSERT and SELECT only, trigger) is added by the Phase 2 migrations.
# Passwords come from the environment; psql variables keep them out of the SQL text and the logs.

if [ -z "${APP_DB_PASSWORD:-}" ]; then
  echo "01-roles.sh: APP_DB_PASSWORD is not set" >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v owner="$POSTGRES_USER" -v db_name="$POSTGRES_DB" -v app_password="$APP_DB_PASSWORD" <<'SQL'
-- The owner role owns the schema the migrations create tables in.
ALTER SCHEMA public OWNER TO :"owner";
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- No temporary tables: the API never uses them.
REVOKE TEMPORARY ON DATABASE :"db_name" FROM PUBLIC;

-- Runtime role: can log in and use the schema, but cannot create or change objects.
CREATE ROLE venzini_app LOGIN PASSWORD :'app_password';
GRANT CONNECT ON DATABASE :"db_name" TO venzini_app;
GRANT USAGE ON SCHEMA public TO venzini_app;

-- Tables and sequences the owner creates later are readable and writable by venzini_app.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO venzini_app;
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO venzini_app;
SQL
