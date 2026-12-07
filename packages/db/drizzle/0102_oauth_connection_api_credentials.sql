-- The MCP server's API session for one connection: one row per user and
-- OAuth client, holding an API token limited to the scopes that connection
-- was granted. "oauth_user_api_credentials" stays, because the release
-- already running reads it during the deploy. The foreign keys take SHARE
-- ROW EXCLUSIVE on "users" and "oauth_clients" for an instant, which the
-- timeout bounds.
--
-- An authorization code keeps the API session its sign-in obtained until
-- the code is exchanged. The two columns are nullable, so the running
-- release keeps inserting codes without them.
SET LOCAL lock_timeout = '5s';
--> statement-breakpoint
CREATE TABLE "oauth_connection_api_credentials" (
  "user_id" uuid NOT NULL,
  "client_id" text NOT NULL,
  "api_jwt" text NOT NULL,
  "api_refresh_token" text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "oauth_connection_api_credentials_user_id_client_id_pk"
    PRIMARY KEY ("user_id", "client_id"),
  CONSTRAINT "oauth_connection_api_credentials_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE cascade,
  CONSTRAINT "oauth_connection_api_credentials_client_id_fk"
    FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX "oauth_connection_api_credentials_client_id_idx" ON "oauth_connection_api_credentials" ("client_id");
--> statement-breakpoint
ALTER TABLE "oauth_authorization_codes"
  ADD COLUMN "api_jwt" text,
  ADD COLUMN "api_refresh_token" text;
