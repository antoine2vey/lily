-- Ends the app-grade API sessions whose refresh tokens the MCP server's
-- legacy per-user table holds in plain text. No release since #556 reads or
-- writes that table. The rows are deleted rather than stamped with
-- "revoked_at", because a refresh honors a revoked token for a minute after
-- its revocation. A token a connection also holds stays. The second
-- statement deletes the plain-text tokens, and the table stays until #590.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
DELETE FROM "refresh_tokens"
WHERE "token_hash" IN (
    SELECT encode(sha256(convert_to("api_refresh_token", 'UTF8')), 'hex')
    FROM "oauth_user_api_credentials"
  )
  AND "token_hash" NOT IN (
    SELECT encode(sha256(convert_to("api_refresh_token", 'UTF8')), 'hex')
    FROM "oauth_connection_api_credentials"
  );
--> statement-breakpoint
DELETE FROM "oauth_user_api_credentials";
