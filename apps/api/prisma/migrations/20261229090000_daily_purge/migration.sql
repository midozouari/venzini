-- The daily purge of old rows (SDD 5.5.5, SEC-P5-01; docs/sdd-deviations.md, known limits). The runtime role gets
-- no new right on any table: it may only run this one function, which works as its owner, takes no parameter and
-- holds every duration itself. PurgeService calls it again and again until nothing is left, because one call
-- removes a limited number of rows: a call stays short, and no request waits for it.
-- No object names a schema, so the migration also runs in the per-file test schemas (SDD 8.2).

-- Gives how many rows of each kind went, or no row at all when another purge is running.
CREATE FUNCTION "purge_old_rows"()
RETURNS TABLE ("plans" integer, "forecasts" integer, "sessions" integer, "login_attempts" integer)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  month_ago timestamptz := now() - interval '30 days';
  oldest_day date := (now() AT TIME ZONE 'Africa/Tunis')::date - 30;
  old_plans varchar[];
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('purge:' || current_schema())) THEN
    RETURN;
  END IF;

  -- Plans nobody decided. Kept: the current plan of a day, a plan with a decision or in the decision log, a plan
  -- whose delivery day or creation is not more than 30 days old, and every plan that a kept plan needs: its
  -- parent, and the plan whose edit set litres that it still respects (plan.constraints).
  WITH RECURSIVE kept AS (
    SELECT p."plan_id"
      FROM "plan" p
     WHERE p."is_current"
        OR p."status" IN ('partly_decided', 'decided')
        OR p."delivery_day" >= oldest_day
        OR p."created_at" >= month_ago
        OR EXISTS (SELECT FROM "decision_log_entry" d WHERE d."plan_id" = p."plan_id")
        OR EXISTS (SELECT FROM "stop" s WHERE s."plan_id" = p."plan_id" AND s."decision_status" <> 'pending')
    UNION
    SELECT needed."plan_id"
      FROM kept k
      JOIN "plan" p ON p."plan_id" = k."plan_id"
     CROSS JOIN LATERAL (
            SELECT p."parent_plan_id" AS "plan_id" WHERE p."parent_plan_id" IS NOT NULL
            UNION ALL
            SELECT e."plan_id"
              FROM jsonb_array_elements(coalesce(p."constraints" -> 'fixed', '[]')) f
              JOIN "plan_edit" e ON e."edit_id" = f ->> 'edit_id'
          ) needed
  )
  -- The newest first (the numbers of a sequence): a plan never goes after its parent.
  SELECT array_agg(o."plan_id") INTO old_plans
    FROM (SELECT p."plan_id"
            FROM "plan" p
           WHERE p."plan_id" NOT IN (SELECT k."plan_id" FROM kept k)
           ORDER BY length(p."plan_id") DESC, p."plan_id" DESC
           LIMIT 200) o;
  DELETE FROM "plan_edit" e WHERE e."plan_id" = ANY (old_plans);
  -- Its routes, stops, quantities and risks go with it (ON DELETE CASCADE).
  DELETE FROM "plan" p WHERE p."plan_id" = ANY (old_plans);
  GET DIAGNOSTICS "plans" = ROW_COUNT;

  -- Forecasts that no plan uses. A plan does not store the IDs of its forecasts, so every forecast that a stored
  -- plan can have used stays: the same model, and a delivery day among the 7 days of the forecast.
  DELETE FROM "forecast" f
   WHERE f."forecast_id" IN (
           SELECT o."forecast_id"
             FROM "forecast" o
            WHERE o."created_at" < month_ago
              AND NOT EXISTS (
                    SELECT FROM "plan" p
                     WHERE p."delivery_day" BETWEEN o."reference_date" + 1 AND o."reference_date" + 7
                       AND coalesce(p."model_versions" ->> 'forecast', o."model_version") = o."model_version")
            LIMIT 5000);
  GET DIAGNOSTICS "forecasts" = ROW_COUNT;

  -- A session ends when it is revoked, or by itself: at most 2 hours after its last request, the longest
  -- SESSION_IDLE_MIN allowed (the database does not know the setting).
  DELETE FROM "session" s
   WHERE s."id" IN (
           SELECT o."id" FROM "session" o
            WHERE coalesce(o."revoked_at", o."last_seen_at" + interval '2 hours') < now() - interval '7 days'
            LIMIT 5000);
  GET DIAGNOSTICS "sessions" = ROW_COUNT;

  DELETE FROM "login_attempt" l
   WHERE l."id" IN (
           SELECT o."id" FROM "login_attempt" o WHERE o."at" < now() - interval '90 days' LIMIT 5000);
  GET DIAGNOSTICS "login_attempts" = ROW_COUNT;

  RETURN NEXT;
END;
$$;

-- The fixed search_path: this schema, and temporary tables last, so nobody can put another table in front.
DO $$
BEGIN
  EXECUTE format('ALTER FUNCTION "purge_old_rows"() SET search_path = %I, pg_temp', current_schema());
END
$$;

REVOKE ALL ON FUNCTION "purge_old_rows"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "purge_old_rows"() TO venzini_app;
