-- P3-T9 (SDD 5.5.5, 5.11.4: venzini_app "read/write on tables, no right to change the schema"; least
-- privilege, docs/sdd-deviations.md). The default privileges of docker/db/init give venzini_app SELECT,
-- INSERT, UPDATE and DELETE on every table venzini_owner creates, including Prisma's own
-- _prisma_migrations, which Prisma creates before the first migration. The API never reads or writes it:
-- only `prisma migrate deploy` does, as venzini_owner. So the runtime role loses every right on it and
-- cannot fake or erase the migration history.
REVOKE ALL ON "_prisma_migrations" FROM venzini_app;
