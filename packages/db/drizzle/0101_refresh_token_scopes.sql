-- A refresh token remembers the scopes of the grant it was issued under, so
-- a refresh signs the same scopes again. Null is the app's own session. The
-- column is nullable with no default: the release already running never
-- writes it, and its rows stay app sessions. The ALTER takes ACCESS
-- EXCLUSIVE on "refresh_tokens" for an instant, which the timeout bounds.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD COLUMN "scopes" text[];
