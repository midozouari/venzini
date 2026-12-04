# Approved deviations from the SDD and the SRS

Where the build differs on purpose from `Venzini 3 - SDD FV.pdf` or `Venzini 2 - SRS FV.pdf`: what
changed, why, and when it was approved. Each one is also recorded in `prompt_log.md` under its task.
Everything not listed here follows the SDD (which wins over the SRS).

| Task | Document reference | Deviation | Reason |
| --- | --- | --- | --- |
| P2-T1 | SDD TBL-07 (`tank`) | `current_level_l` and `level_updated_at` are optional, together. | ST017 has no level reading and must show "Data unavailable" (ERR-DATA-01). |
| P2-T3 | SDD TBL-24 (`decision_log_entry`) | `correlation_id` is `varchar(100)` with the safe-ID check, not `uuid`. | Decisions made with client correlation IDs must still be saved. |
| P2-T5 | SRS FR-74, SDD 5.11.3 and 8.2 | The v1 data set has 3 years of sales history, not 365 days (the 28-day held-back period is unchanged). | A model needs more than one year to learn a trend and yearly seasonality. Details: `sample-data-rules.md`. |
| P2-T10 | SDD Appendix B and ADR-02 | ALG-09 (distance matrix, Floyd-Warshall) lives in `packages/contracts/src/road-distance.ts`, not in an `apps/api/src/<module>/engine/` folder. | It removes the duplicate ALG-09 (CQ-P2-02) and gives one rounding rule. `contracts` is the only package both the API and the sample-data generator can import: the API depends on sample-data for its seed, and the API image leaves sample-data out. The engine coverage gate (80% lines) covers the file through the `contracts` coverage run. |
| P3-T5 | SDD 5.6.1 (256 KB body limit), SDD 6.1.3 and SRS 14.2 (error codes) | A JSON body over 256 KB gets HTTP **413** with **ERR-VAL-02** ("Request body: is too large"), not the code's usual 400. | The SDD sets the 256 KB limit but names no code for it, and no SRS 14.2 code has 413. Reusing ERR-VAL-02 with the right HTTP status avoids inventing a new code. |
| P3-T6 | SRS FR-05 and 12, SDD API-04 | The refusal to leave no active admin (an admin demoting themselves when they are the only one, or two admins deactivating each other at the same moment) uses ERR-VAL-07, whose wording is "You can't deactivate your own admin account." Neither document gives a code for this case. | SRS FR-05 links ERR-VAL-07 to "at least one active admin remains"; no new error code is invented. The `field` (`role` or `status`) shows which change was refused. |
| P3-T6 | SDD 6.1.2 and API-04 (security addition) | A password reset by the admin (`PATCH /users/{id}` with `password`) also revokes all of the user's sessions, and is logged in OBS-L3 (`user.password_reset`) with the number of sessions revoked. The SDD revokes sessions only on deactivation and role change. | OWASP: invalidate sessions when the password changes, so a reset also locks out whoever may hold a compromised account. |
