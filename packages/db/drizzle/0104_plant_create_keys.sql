-- One row per Idempotency-Key a user sent with POST /api/v1/plants. The
-- create deletes the user's rows older than 24 hours. "settled_at" is set
-- once the create's photo and award have run, so a retry of a create that
-- stopped after its commit runs them instead. The foreign keys take
-- SHARE ROW EXCLUSIVE on "users" and "plants" for an instant, which the
-- timeout bounds. The running release never reads the table.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "plant_create_keys" (
  "user_id" uuid NOT NULL,
  "key" text NOT NULL,
  "request_hash" text NOT NULL,
  "plant_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "settled_at" timestamp with time zone,
  CONSTRAINT "plant_create_keys_user_id_key_pk" PRIMARY KEY ("user_id", "key"),
  CONSTRAINT "plant_create_keys_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade,
  CONSTRAINT "plant_create_keys_plant_id_plants_id_fk"
    FOREIGN KEY ("plant_id") REFERENCES "plants"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX "plant_create_keys_plant_id_idx" ON "plant_create_keys" ("plant_id");
