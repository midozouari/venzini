#!/bin/sh
# One-shot "migrate" container (SDD 5.11.4 step 4, first half): database migrations, then the seed of an
# empty database, both as the owner role venzini_owner, then it exits. The api container starts only after this finishes successfully, and
# never receives MIGRATE_DATABASE_URL.
set -e

if [ -z "${MIGRATE_DATABASE_URL:-}" ]; then
  echo "migrate: MIGRATE_DATABASE_URL is not set" >&2
  exit 1
fi

# prisma.config.ts gives the CLI MIGRATE_DATABASE_URL (venzini_owner).
./node_modules/.bin/prisma migrate deploy

# Seed (SDD 5.11.2-5.11.4, P2-T6): only an empty database; a filled one is skipped. The seed loads demo
# accounts with the shared DEMO_PASSWORD, one of them an admin, so it runs only when SEED_ON_START=true.
if [ "${SEED_ON_START:-false}" = "true" ]; then
  ./node_modules/.bin/tsx prisma/seed.ts --scenario "${SEED_SCENARIO:-SC-01}" --skip-if-seeded
else
  echo "migrate: SEED_ON_START is not true: no sample data and no demo accounts"
fi

echo "migrate: done"
