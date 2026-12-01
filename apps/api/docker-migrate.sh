#!/bin/sh
# One-shot "migrate" container (SDD 5.11.4 step 4, first half): database migrations as the owner role
# venzini_owner, then it exits. The api container starts only after this finishes successfully, and
# never receives MIGRATE_DATABASE_URL.
set -e

if [ -z "${MIGRATE_DATABASE_URL:-}" ]; then
  echo "migrate: MIGRATE_DATABASE_URL is not set" >&2
  exit 1
fi

# prisma.config.ts gives the CLI MIGRATE_DATABASE_URL (venzini_owner).
./node_modules/.bin/prisma migrate deploy

# Phase 2: seed an empty database here when SEED_ON_START is true (SEED_SCENARIO, DEMO_PASSWORD;
# SDD 5.11.2, 5.11.3), still as the owner role and before the api starts.

echo "migrate: done"
