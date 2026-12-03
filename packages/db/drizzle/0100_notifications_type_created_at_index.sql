-- migrate:no-transaction
-- The hourly tip fatigue read selects recent rows of some types for every
-- user, which no index served, so it scanned the table. This file creates
-- that index and nothing else: it writes no row.
-- A failed concurrent build leaves an INVALID index that IF NOT EXISTS would
-- keep, so drop one before building.
SET lock_timeout = '5s';
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE c.relname = 'notifications_type_created_at_idx' AND NOT i.indisvalid
  ) THEN
    DROP INDEX notifications_type_created_at_idx;
  END IF;
END $$;
--> statement-breakpoint
RESET lock_timeout;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "notifications_type_created_at_idx"
  ON "notifications" USING btree ("type", "created_at");
