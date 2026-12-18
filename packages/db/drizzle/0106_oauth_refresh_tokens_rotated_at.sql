-- A refresh marks the MCP refresh token it spends instead of deleting it, so
-- a revoke of a spent token still finds its connection (#598). The auth
-- cleanup deletes a marked token once it expires.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "oauth_refresh_tokens" ADD COLUMN "rotated_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX "oauth_refresh_tokens_user_id_client_id_idx"
  ON "oauth_refresh_tokens" USING btree ("user_id", "client_id");
--> statement-breakpoint
CREATE INDEX "oauth_refresh_tokens_rotated_expires_at_idx"
  ON "oauth_refresh_tokens" USING btree ("expires_at")
  WHERE "rotated_at" IS NOT NULL;
