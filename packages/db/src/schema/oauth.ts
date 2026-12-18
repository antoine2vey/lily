import { users } from '@lily/db/schema/users'
import { sql } from 'drizzle-orm'
import {
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * OAuth client registrations — dynamic client registration per MCP spec.
 * Each MCP client (Claude Desktop, Claude Code, etc.) gets a unique registration.
 */
export const oauthClients = pgTable('oauth_clients', {
  clientId: text('client_id').primaryKey(),
  clientSecret: text('client_secret'),
  clientSecretExpiresAt: timestamp('client_secret_expires_at', {
    withTimezone: true,
  }),
  redirectUris: text('redirect_uris').array().notNull(),
  clientName: text('client_name'),
  clientUri: text('client_uri'),
  logoUri: text('logo_uri'),
  scope: text('scope'),
  grantTypes: text('grant_types').array(),
  responseTypes: text('response_types').array(),
  tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
  clientIdIssuedAt: timestamp('client_id_issued_at', {
    withTimezone: true,
  }).defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
})

/**
 * OAuth access tokens — short-lived tokens for MCP requests.
 */
export const oauthAccessTokens = pgTable('oauth_access_tokens', {
  token: text('token').primaryKey(),
  clientId: text('client_id')
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  scopes: text('scopes').array().notNull(),
  resource: text('resource'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
})

/**
 * OAuth refresh tokens — long-lived tokens for automatic token renewal.
 * A refresh sets `rotatedAt` on the token it spends and keeps the row until
 * it expires, so a revoke of a spent token still ends its connection.
 */
export const oauthRefreshTokens = pgTable(
  'oauth_refresh_tokens',
  {
    token: text('token').primaryKey(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    scopes: text('scopes').array().notNull(),
    resource: text('resource'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('oauth_refresh_tokens_user_id_client_id_idx').on(
      table.userId,
      table.clientId
    ),
    index('oauth_refresh_tokens_rotated_expires_at_idx')
      .on(table.expiresAt)
      .where(sql`${table.rotatedAt} IS NOT NULL`),
  ]
)

/**
 * OAuth authorization codes — short-lived codes exchanged for tokens.
 * These are consumed once during the code exchange flow.
 */
export const oauthAuthorizationCodes = pgTable('oauth_authorization_codes', {
  authorizationCode: text('authorization_code').primaryKey(),
  clientId: text('client_id')
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: 'cascade' }),
  userId: text('user_id').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  scopes: text('scopes').array().notNull(),
  state: text('state'),
  resource: text('resource'),
  // The API session the sign-in obtained. The code exchange makes it the
  // connection's, so an authorization never redeemed changes nothing. A code
  // issued before these columns has none.
  apiJwt: text('api_jwt'),
  apiRefreshToken: text('api_refresh_token'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
})

/**
 * The MCP server's API session for one connection, a user signed in through
 * one OAuth client. Its API JWT carries the scopes that connection was
 * granted, so the API refuses what the connection may not do. The code
 * exchange of a new authorization of the same client replaces the row.
 */
export const oauthConnectionApiCredentials = pgTable(
  'oauth_connection_api_credentials',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
    apiJwt: text('api_jwt').notNull(),
    apiRefreshToken: text('api_refresh_token').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.clientId] }),
    // The generated name passes the 63-byte limit, which Postgres truncates.
    foreignKey({
      name: 'oauth_connection_api_credentials_client_id_fk',
      columns: [table.clientId],
      foreignColumns: [oauthClients.clientId],
    }).onDelete('cascade'),
    index('oauth_connection_api_credentials_client_id_idx').on(table.clientId),
  ]
)

/**
 * The MCP server's API session per user, shared by every connection, from
 * before `oauthConnectionApiCredentials`. No code reads or writes it.
 * `0103_revoke_legacy_mcp_api_sessions.sql` emptied it and ended the app
 * sessions its refresh tokens held. It stays until #590 drops it.
 */
export const oauthUserApiCredentials = pgTable('oauth_user_api_credentials', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  apiJwt: text('api_jwt').notNull(),
  apiRefreshToken: text('api_refresh_token').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
})
