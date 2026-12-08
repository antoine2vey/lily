-- migrate:no-transaction
-- The recent care feed reads the plants a user holds, dead ones included,
-- and the partial plants_canopy_id_living_idx covers only living plants.
-- This file creates that index and nothing else: it writes no row.
-- A failed concurrent build leaves an INVALID index that IF NOT EXISTS would
-- keep, so drop one before building.
SET lock_timeout = '5s';
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE c.relname = 'plants_canopy_id_idx' AND NOT i.indisvalid
  ) THEN
    DROP INDEX plants_canopy_id_idx;
  END IF;
END $$;
--> statement-breakpoint
RESET lock_timeout;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "plants_canopy_id_idx"
  ON "plants" USING btree ("canopy_id");
