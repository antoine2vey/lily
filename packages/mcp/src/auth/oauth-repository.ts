import * as PgDrizzle from '@lily/db/effect-drizzle'
import {
  oauthAccessTokens,
  oauthAuthorizationCodes,
  oauthClients,
  oauthConnectionApiCredentials,
  oauthRefreshTokens,
  rateLimits,
} from '@lily/db/schema'
import type { ClientMetadataUrl } from '@lily/mcp/auth/client-metadata'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { Array, Context, DateTime, Effect, Layer, Option, pipe } from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import type { SqlError } from 'effect/sql/SqlError'

export interface OAuthClient {
  readonly client_id: string
  readonly client_secret?: string | undefined
  readonly client_secret_expires_at?: number | undefined
  readonly redirect_uris: readonly string[]
  readonly client_name?: string | undefined
  readonly client_uri?: string | undefined
  readonly logo_uri?: string | undefined
  readonly scope?: string | undefined
  readonly grant_types?: readonly string[] | undefined
  readonly response_types?: readonly string[] | undefined
  readonly token_endpoint_auth_method?: string | undefined
  readonly client_id_issued_at?: number | undefined
}

export interface AuthorizationCode {
  readonly authorizationCode: string
  readonly clientId: string
  readonly userId: string
  readonly redirectUri: string
  readonly codeChallenge: string
  readonly scopes: readonly string[]
  readonly expiresAt: Date
  readonly state?: string | undefined
  readonly resource?: string | undefined
  /**
   * The API session the sign-in obtained for this authorization. It becomes
   * the connection's only when the code is exchanged. A code issued by a
   * release before this one has none.
   */
  readonly apiSession: Option.Option<ApiSession>
}

export interface AccessToken {
  readonly token: string
  readonly clientId: string
  readonly userId: string
  readonly scopes: readonly string[]
  readonly expiresAt: Date
  readonly resource?: string | undefined
}

/** A stored access token with the redirect URIs its client registered. */
export interface IssuedAccessToken extends AccessToken {
  readonly clientRedirectUris: readonly string[]
}

export interface RefreshToken {
  readonly token: string
  readonly clientId: string
  readonly userId: string
  readonly scopes: readonly string[]
  readonly expiresAt: Date
  readonly resource?: string | undefined
}

/** One connection, a user signed in through one OAuth client. */
export interface ConnectionKey {
  readonly userId: string
  readonly clientId: string
}

/** An API JWT limited to the scopes of one authorization, and its refresh token. */
export interface ApiSession {
  readonly apiJwt: string
  readonly apiRefreshToken: string
}

/** The API session of one connection, limited to the scopes it was granted. */
export interface ConnectionApiCredentials extends ConnectionKey, ApiSession {}

/** The tokens one grant issues to a client. */
export interface IssuedTokens {
  readonly accessToken: AccessToken
  readonly refreshToken: RefreshToken
  /** Replaces the connection's API session when the grant brings one. */
  readonly apiSession: Option.Option<ApiSession>
}

/** The tokens a refresh grant issues. It never brings an API session. */
export type RotatedTokens = Omit<IssuedTokens, 'apiSession'>

export interface IOAuthRepository {
  readonly getClient: (
    clientId: string
  ) => Effect.Effect<Option.Option<OAuthClient>, SqlError>
  readonly registerClient: (
    client: Omit<OAuthClient, 'client_id' | 'client_id_issued_at'> & {
      readonly client_id?: string | undefined
      readonly client_id_issued_at?: number | undefined
    }
  ) => Effect.Effect<OAuthClient, SqlError>
  /**
   * Keeps one row per client metadata document URL, which the codes and
   * tokens of that client reference. The row holds no metadata: the document
   * is read from its URL on every authorization.
   */
  readonly saveMetadataDocumentClient: (
    clientId: ClientMetadataUrl
  ) => Effect.Effect<void, SqlError>
  readonly saveAuthorizationCode: (
    code: AuthorizationCode
  ) => Effect.Effect<void, SqlError>
  readonly getAuthorizationCode: (
    code: string
  ) => Effect.Effect<Option.Option<AuthorizationCode>, SqlError>
  readonly revokeAuthorizationCode: (
    code: string
  ) => Effect.Effect<void, SqlError>
  /** Atomically consume (delete + return) an authorization code. */
  readonly consumeAuthorizationCode: (
    code: string
  ) => Effect.Effect<Option.Option<AuthorizationCode>, SqlError>
  readonly getAccessToken: (
    token: string
  ) => Effect.Effect<Option.Option<IssuedAccessToken>, SqlError>
  readonly revokeAccessToken: (token: string) => Effect.Effect<void, SqlError>
  readonly getRefreshToken: (
    token: string
  ) => Effect.Effect<Option.Option<RefreshToken>, SqlError>
  /**
   * Ends the connection of a refresh token, current or rotated: deletes
   * every access and refresh token of its user and client, in one
   * transaction (RFC 7009 §2.1).
   */
  readonly revokeRefreshTokenGrant: (
    token: string
  ) => Effect.Effect<void, SqlError>
  /**
   * Marks the refresh token `used` rotated and saves the tokens that replace
   * it, all or none, only while `used` is not rotated yet. `false` when a
   * concurrent refresh or a revoke got to it first.
   */
  readonly rotateRefreshToken: (
    used: string,
    tokens: RotatedTokens
  ) => Effect.Effect<boolean, SqlError>
  /**
   * Saves the access and refresh tokens of one grant and, when it brings
   * one, replaces the API session of their connection. All of it, or none.
   */
  readonly saveIssuedTokens: (
    tokens: IssuedTokens
  ) => Effect.Effect<void, SqlError>
  /**
   * Stores a renewed API session, only while the connection still holds the
   * refresh token `used`. `false` when another write replaced it first: a
   * concurrent renewal, or a new authorization of the client.
   */
  readonly renewConnectionApiCredentials: (
    renewed: ConnectionApiCredentials,
    used: string
  ) => Effect.Effect<boolean, SqlError>
  readonly getConnectionApiCredentials: (
    connection: ConnectionKey
  ) => Effect.Effect<Option.Option<ConnectionApiCredentials>, SqlError>
  readonly countAttempt: (
    key: string,
    windowSeconds: number
  ) => Effect.Effect<AttemptCount, SqlError>
}

export interface AttemptCount {
  readonly count: number
  readonly windowStart: DateTime.Utc
}

export class OAuthRepository extends Context.Service<
  OAuthRepository,
  IOAuthRepository
>()('OAuthRepository') {}

const rowToClient = (row: typeof oauthClients.$inferSelect): OAuthClient => ({
  client_id: row.clientId,
  client_secret: row.clientSecret ?? undefined,
  client_secret_expires_at: row.clientSecretExpiresAt
    ? Math.floor(row.clientSecretExpiresAt.getTime() / 1000)
    : undefined,
  redirect_uris: row.redirectUris,
  client_name: row.clientName ?? undefined,
  client_uri: row.clientUri ?? undefined,
  logo_uri: row.logoUri ?? undefined,
  scope: row.scope ?? undefined,
  grant_types: row.grantTypes ?? undefined,
  response_types: row.responseTypes ?? undefined,
  token_endpoint_auth_method: row.tokenEndpointAuthMethod ?? undefined,
  client_id_issued_at: row.clientIdIssuedAt
    ? Math.floor(row.clientIdIssuedAt.getTime() / 1000)
    : undefined,
})

const rowToAuthCode = (
  row: typeof oauthAuthorizationCodes.$inferSelect
): AuthorizationCode => ({
  authorizationCode: row.authorizationCode,
  clientId: row.clientId,
  userId: row.userId,
  redirectUri: row.redirectUri,
  codeChallenge: row.codeChallenge,
  scopes: row.scopes ?? [],
  expiresAt: row.expiresAt,
  ...(row.state != null ? { state: row.state } : {}),
  ...(row.resource != null ? { resource: row.resource } : {}),
  apiSession:
    row.apiJwt != null && row.apiRefreshToken != null
      ? Option.some({
          apiJwt: row.apiJwt,
          apiRefreshToken: row.apiRefreshToken,
        })
      : Option.none(),
})

const rowToAccessToken = (
  row: typeof oauthAccessTokens.$inferSelect
): AccessToken => ({
  token: row.token,
  clientId: row.clientId,
  userId: row.userId,
  scopes: row.scopes,
  expiresAt: row.expiresAt,
  ...(row.resource != null ? { resource: row.resource } : {}),
})

const rowToRefreshToken = (
  row: typeof oauthRefreshTokens.$inferSelect
): RefreshToken => ({
  token: row.token,
  clientId: row.clientId,
  userId: row.userId,
  scopes: row.scopes,
  expiresAt: row.expiresAt,
  ...(row.resource != null ? { resource: row.resource } : {}),
})

/** The api's advisory locks (`packages/api/src/kernel/locks.ts`) use keyspaces 1 to 3. */
const CONNECTION_LOCK_KEYSPACE = 4

export const OAuthRepositoryLive = Layer.effect(
  OAuthRepository,
  Effect.gen(function* () {
    const db = yield* PgDrizzle.PgDrizzle
    const sqlClient = yield* SqlClient.SqlClient

    const saveAccessToken = (token: AccessToken) =>
      db
        .insert(oauthAccessTokens)
        .values({
          token: token.token,
          clientId: token.clientId,
          userId: token.userId,
          scopes: token.scopes as string[],
          resource: token.resource ?? null,
          expiresAt: token.expiresAt,
        })
        .pipe(Effect.withSpan('OAuthRepository.saveAccessToken'))

    const saveRefreshToken = (token: RefreshToken) =>
      db
        .insert(oauthRefreshTokens)
        .values({
          token: token.token,
          clientId: token.clientId,
          userId: token.userId,
          scopes: token.scopes as string[],
          resource: token.resource ?? null,
          expiresAt: token.expiresAt,
        })
        .pipe(Effect.withSpan('OAuthRepository.saveRefreshToken'))

    // A rotation inserts a token that a concurrent revoke's delete could not
    // see, so both take this lock first and run one after the other.
    const lockConnection = ({ userId, clientId }: ConnectionKey) =>
      sqlClient`SELECT pg_advisory_xact_lock(${CONNECTION_LOCK_KEYSPACE}::int4, hashtext(${`${userId}:${clientId}`}))`

    const replaceConnectionApiCredentials = (
      creds: ConnectionApiCredentials
    ) => {
      const now = DateTime.toDateUtc(DateTime.nowUnsafe())
      return db
        .insert(oauthConnectionApiCredentials)
        .values({
          userId: creds.userId,
          clientId: creds.clientId,
          apiJwt: creds.apiJwt,
          apiRefreshToken: creds.apiRefreshToken,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            oauthConnectionApiCredentials.userId,
            oauthConnectionApiCredentials.clientId,
          ],
          set: {
            apiJwt: creds.apiJwt,
            apiRefreshToken: creds.apiRefreshToken,
            updatedAt: now,
          },
        })
    }

    return {
      getClient: Effect.fn('OAuthRepository.getClient')(function* (
        clientId: string
      ) {
        const rows = yield* db
          .select()
          .from(oauthClients)
          .where(eq(oauthClients.clientId, clientId))
        return pipe(Array.head(rows), Option.map(rowToClient))
      }),

      registerClient: Effect.fn('OAuthRepository.registerClient')(function* (
        client: Omit<OAuthClient, 'client_id' | 'client_id_issued_at'> & {
          readonly client_id?: string | undefined
          readonly client_id_issued_at?: number | undefined
        }
      ) {
        const clientId = client.client_id ?? crypto.randomUUID()
        const clientIdIssuedAt = client.client_id_issued_at
          ? DateTime.toDateUtc(
              DateTime.makeUnsafe(client.client_id_issued_at * 1000)
            )
          : DateTime.toDateUtc(DateTime.nowUnsafe())

        yield* db.insert(oauthClients).values({
          clientId,
          clientSecret: client.client_secret ?? null,
          clientSecretExpiresAt: client.client_secret_expires_at
            ? DateTime.toDateUtc(
                DateTime.makeUnsafe(client.client_secret_expires_at * 1000)
              )
            : null,
          redirectUris: client.redirect_uris as string[],
          clientName: client.client_name ?? null,
          clientUri: client.client_uri ?? null,
          logoUri: client.logo_uri ?? null,
          scope: client.scope ?? null,
          grantTypes: (client.grant_types as string[]) ?? null,
          responseTypes: (client.response_types as string[]) ?? null,
          tokenEndpointAuthMethod: client.token_endpoint_auth_method ?? null,
          clientIdIssuedAt,
        })

        return {
          ...client,
          client_id: clientId,
          client_id_issued_at: Math.floor(clientIdIssuedAt.getTime() / 1000),
        } as OAuthClient
      }),

      saveMetadataDocumentClient: (clientId) =>
        db
          .insert(oauthClients)
          .values({
            clientId,
            redirectUris: [],
            tokenEndpointAuthMethod: 'none',
          })
          .onConflictDoNothing({ target: oauthClients.clientId })
          .pipe(Effect.asVoid),

      saveAuthorizationCode: (code) =>
        db
          .insert(oauthAuthorizationCodes)
          .values({
            authorizationCode: code.authorizationCode,
            clientId: code.clientId,
            userId: code.userId,
            redirectUri: code.redirectUri,
            codeChallenge: code.codeChallenge,
            scopes: code.scopes as string[],
            state: code.state ?? null,
            resource: code.resource ?? null,
            expiresAt: code.expiresAt,
            apiJwt: Option.getOrNull(
              Option.map(code.apiSession, (session) => session.apiJwt)
            ),
            apiRefreshToken: Option.getOrNull(
              Option.map(code.apiSession, (session) => session.apiRefreshToken)
            ),
          })
          .pipe(Effect.withSpan('OAuthRepository.saveAuthorizationCode')),

      getAuthorizationCode: Effect.fn('OAuthRepository.getAuthorizationCode')(
        function* (code: string) {
          const rows = yield* db
            .select()
            .from(oauthAuthorizationCodes)
            .where(eq(oauthAuthorizationCodes.authorizationCode, code))
          return pipe(Array.head(rows), Option.map(rowToAuthCode))
        }
      ),

      revokeAuthorizationCode: Effect.fn(
        'OAuthRepository.revokeAuthorizationCode'
      )(function* (code: string) {
        yield* db
          .delete(oauthAuthorizationCodes)
          .where(eq(oauthAuthorizationCodes.authorizationCode, code))
      }),

      consumeAuthorizationCode: Effect.fn(
        'OAuthRepository.consumeAuthorizationCode'
      )(function* (code: string) {
        const rows = yield* db
          .delete(oauthAuthorizationCodes)
          .where(eq(oauthAuthorizationCodes.authorizationCode, code))
          .returning()
        return pipe(Array.head(rows), Option.map(rowToAuthCode))
      }),

      getAccessToken: Effect.fn('OAuthRepository.getAccessToken')(function* (
        accessToken: string
      ) {
        const rows = yield* db
          .select({
            token: oauthAccessTokens,
            clientRedirectUris: oauthClients.redirectUris,
          })
          .from(oauthAccessTokens)
          .innerJoin(
            oauthClients,
            eq(oauthClients.clientId, oauthAccessTokens.clientId)
          )
          .where(eq(oauthAccessTokens.token, accessToken))
        return pipe(
          Array.head(rows),
          Option.map(({ token, clientRedirectUris }) => ({
            ...rowToAccessToken(token),
            clientRedirectUris,
          }))
        )
      }),

      revokeAccessToken: Effect.fn('OAuthRepository.revokeAccessToken')(
        function* (accessToken: string) {
          yield* db
            .delete(oauthAccessTokens)
            .where(eq(oauthAccessTokens.token, accessToken))
        }
      ),

      getRefreshToken: Effect.fn('OAuthRepository.getRefreshToken')(function* (
        refreshToken: string
      ) {
        const rows = yield* db
          .select()
          .from(oauthRefreshTokens)
          .where(eq(oauthRefreshTokens.token, refreshToken))
        return pipe(Array.head(rows), Option.map(rowToRefreshToken))
      }),

      revokeRefreshTokenGrant: Effect.fn(
        'OAuthRepository.revokeRefreshTokenGrant'
      )(function* (refreshToken: string) {
        const revoked = yield* db
          .select({
            userId: oauthRefreshTokens.userId,
            clientId: oauthRefreshTokens.clientId,
          })
          .from(oauthRefreshTokens)
          .where(eq(oauthRefreshTokens.token, refreshToken))
        yield* Effect.forEach(
          revoked,
          (connection) =>
            sqlClient.withTransaction(
              Effect.gen(function* () {
                yield* lockConnection(connection)
                yield* db
                  .delete(oauthRefreshTokens)
                  .where(
                    and(
                      eq(oauthRefreshTokens.userId, connection.userId),
                      eq(oauthRefreshTokens.clientId, connection.clientId)
                    )
                  )
                yield* db
                  .delete(oauthAccessTokens)
                  .where(
                    and(
                      eq(oauthAccessTokens.userId, connection.userId),
                      eq(oauthAccessTokens.clientId, connection.clientId)
                    )
                  )
              })
            ),
          { discard: true }
        )
      }),

      rotateRefreshToken: Effect.fn('OAuthRepository.rotateRefreshToken')(
        function* (used: string, { accessToken, refreshToken }: RotatedTokens) {
          return yield* sqlClient.withTransaction(
            Effect.gen(function* () {
              yield* lockConnection(refreshToken)
              const spent = yield* db
                .update(oauthRefreshTokens)
                .set({ rotatedAt: DateTime.toDateUtc(DateTime.nowUnsafe()) })
                .where(
                  and(
                    eq(oauthRefreshTokens.token, used),
                    isNull(oauthRefreshTokens.rotatedAt)
                  )
                )
                .returning({ token: oauthRefreshTokens.token })
              if (!Array.isArrayNonEmpty(spent)) {
                return false
              }
              yield* saveAccessToken(accessToken)
              yield* saveRefreshToken(refreshToken)
              return true
            })
          )
        }
      ),

      saveIssuedTokens: Effect.fn('OAuthRepository.saveIssuedTokens')(
        function* ({ accessToken, refreshToken, apiSession }: IssuedTokens) {
          yield* sqlClient.withTransaction(
            Effect.all(
              [
                saveAccessToken(accessToken),
                saveRefreshToken(refreshToken),
                Option.match(apiSession, {
                  onNone: () => Effect.void,
                  onSome: (session) =>
                    replaceConnectionApiCredentials({
                      userId: accessToken.userId,
                      clientId: accessToken.clientId,
                      ...session,
                    }),
                }),
              ],
              { discard: true }
            )
          )
        }
      ),

      renewConnectionApiCredentials: Effect.fn(
        'OAuthRepository.renewConnectionApiCredentials'
      )(function* (renewed: ConnectionApiCredentials, used: string) {
        const rows = yield* db
          .update(oauthConnectionApiCredentials)
          .set({
            apiJwt: renewed.apiJwt,
            apiRefreshToken: renewed.apiRefreshToken,
            updatedAt: DateTime.toDateUtc(DateTime.nowUnsafe()),
          })
          .where(
            and(
              eq(oauthConnectionApiCredentials.userId, renewed.userId),
              eq(oauthConnectionApiCredentials.clientId, renewed.clientId),
              eq(oauthConnectionApiCredentials.apiRefreshToken, used)
            )
          )
          .returning({ userId: oauthConnectionApiCredentials.userId })
        return Array.isArrayNonEmpty(rows)
      }),

      getConnectionApiCredentials: Effect.fn(
        'OAuthRepository.getConnectionApiCredentials'
      )(function* ({ userId, clientId }: ConnectionKey) {
        const rows = yield* db
          .select({
            userId: oauthConnectionApiCredentials.userId,
            clientId: oauthConnectionApiCredentials.clientId,
            apiJwt: oauthConnectionApiCredentials.apiJwt,
            apiRefreshToken: oauthConnectionApiCredentials.apiRefreshToken,
          })
          .from(oauthConnectionApiCredentials)
          .where(
            and(
              eq(oauthConnectionApiCredentials.userId, userId),
              eq(oauthConnectionApiCredentials.clientId, clientId)
            )
          )
        return Array.head(rows)
      }),

      countAttempt: Effect.fn('OAuthRepository.countAttempt')(function* (
        key: string,
        windowSeconds: number
      ) {
        const now = DateTime.nowUnsafe()
        const windowExpired = sql`${rateLimits.windowStart} < ${DateTime.formatIso(
          DateTime.subtract(now, { seconds: windowSeconds })
        )}::timestamptz`
        const rows = yield* db
          .insert(rateLimits)
          .values({ key, count: 1, windowStart: DateTime.toDateUtc(now) })
          .onConflictDoUpdate({
            target: rateLimits.key,
            set: {
              count: sql`CASE WHEN ${windowExpired} THEN 1 ELSE ${rateLimits.count} + 1 END`,
              windowStart: sql`CASE WHEN ${windowExpired} THEN excluded.window_start ELSE ${rateLimits.windowStart} END`,
            },
          })
          .returning({
            count: rateLimits.count,
            windowStart: rateLimits.windowStart,
          })
        return pipe(
          Array.head(rows),
          Option.match({
            onNone: (): AttemptCount => ({ count: 1, windowStart: now }),
            onSome: (row) => ({
              count: row.count,
              windowStart: DateTime.fromDateUnsafe(row.windowStart),
            }),
          })
        )
      }),
    }
  })
)
