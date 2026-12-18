import {
  type AccessToken,
  type AuthorizationCode,
  type ConnectionApiCredentials,
  type ConnectionKey,
  type IOAuthRepository,
  type OAuthClient,
  OAuthRepository,
  type RefreshToken,
} from '@lily/mcp/auth/oauth-repository'
import { Array, DateTime, Effect, Layer, Option, pipe } from 'effect'

const sameConnection = (a: ConnectionKey, b: ConnectionKey) =>
  a.userId === b.userId && a.clientId === b.clientId

/** The OAuth store in memory, with the same atomic writes as the database. */
export const createInMemoryOAuthRepository = () => {
  const clients: OAuthClient[] = []
  let authCodes: AuthorizationCode[] = []
  let accessTokens: AccessToken[] = []
  let refreshTokens: RefreshToken[] = []
  let rotatedRefreshTokens: RefreshToken[] = []
  let apiCredentials: ConnectionApiCredentials[] = []

  const replaceSession = (creds: ConnectionApiCredentials) => {
    apiCredentials = pipe(
      Array.filter(apiCredentials, (c) => !sameConnection(c, creds)),
      Array.append(creds)
    )
  }

  const attempts = new Map<string, number>()
  const repo: IOAuthRepository = {
    countAttempt: (key) =>
      Effect.sync(() => {
        const count = (attempts.get(key) ?? 0) + 1
        attempts.set(key, count)
        return { count, windowStart: DateTime.nowUnsafe() }
      }),
    getClient: (clientId) =>
      Effect.succeed(Array.findFirst(clients, (c) => c.client_id === clientId)),

    registerClient: (params) =>
      Effect.sync(() => {
        const client: OAuthClient = {
          ...params,
          client_id: params.client_id ?? crypto.randomUUID(),
          client_id_issued_at: Math.floor(Date.now() / 1000),
        }
        clients.push(client)
        return client
      }),

    saveMetadataDocumentClient: (clientId) =>
      Effect.sync(() => {
        if (!Array.some(clients, (c) => c.client_id === clientId)) {
          clients.push({ client_id: clientId, redirect_uris: [] })
        }
      }),

    saveAuthorizationCode: (code) =>
      Effect.sync(() => {
        authCodes.push(code)
      }),

    getAuthorizationCode: (code) =>
      Effect.succeed(
        Array.findFirst(authCodes, (c) => c.authorizationCode === code)
      ),

    revokeAuthorizationCode: (code) =>
      Effect.sync(() => {
        authCodes = Array.filter(authCodes, (c) => c.authorizationCode !== code)
      }),

    consumeAuthorizationCode: (code) =>
      Effect.sync(() => {
        const found = Array.findFirst(
          authCodes,
          (c) => c.authorizationCode === code
        )
        authCodes = Array.filter(authCodes, (c) => c.authorizationCode !== code)
        return found
      }),

    getAccessToken: (token) =>
      Effect.succeed(
        pipe(
          Array.findFirst(accessTokens, (t) => t.token === token),
          Option.map((found) => ({
            ...found,
            clientRedirectUris: pipe(
              Array.findFirst(clients, (c) => c.client_id === found.clientId),
              Option.match({
                onNone: () => [],
                onSome: (client) => client.redirect_uris,
              })
            ),
          }))
        )
      ),

    revokeAccessToken: (token) =>
      Effect.sync(() => {
        accessTokens = Array.filter(accessTokens, (t) => t.token !== token)
      }),

    getRefreshToken: (token) =>
      Effect.succeed(Array.findFirst(refreshTokens, (t) => t.token === token)),

    revokeRefreshTokenGrant: (token) =>
      Effect.sync(() => {
        Option.map(
          Array.findFirst(
            Array.appendAll(refreshTokens, rotatedRefreshTokens),
            (t) => t.token === token
          ),
          (revoked) => {
            const kept = (t: ConnectionKey) => !sameConnection(t, revoked)
            refreshTokens = Array.filter(refreshTokens, kept)
            rotatedRefreshTokens = Array.filter(rotatedRefreshTokens, kept)
            accessTokens = Array.filter(accessTokens, kept)
          }
        )
      }),

    rotateRefreshToken: (used, tokens) =>
      Effect.sync(() =>
        Option.match(
          Array.findFirst(refreshTokens, (t) => t.token === used),
          {
            onNone: () => false,
            onSome: (spent) => {
              refreshTokens = Array.filter(refreshTokens, (t) => t !== spent)
              rotatedRefreshTokens.push(spent)
              accessTokens.push(tokens.accessToken)
              refreshTokens.push(tokens.refreshToken)
              return true
            },
          }
        )
      ),

    saveIssuedTokens: ({ accessToken, refreshToken, apiSession }) =>
      Effect.sync(() => {
        accessTokens.push(accessToken)
        refreshTokens.push(refreshToken)
        Option.map(apiSession, (session) =>
          replaceSession({
            userId: accessToken.userId,
            clientId: accessToken.clientId,
            ...session,
          })
        )
      }),

    renewConnectionApiCredentials: (renewed, used) =>
      Effect.sync(() => {
        const holdsUsed = Array.some(
          apiCredentials,
          (c) => sameConnection(c, renewed) && c.apiRefreshToken === used
        )
        if (holdsUsed) {
          replaceSession(renewed)
        }
        return holdsUsed
      }),

    getConnectionApiCredentials: (connection) =>
      Effect.sync(() =>
        Array.findFirst(apiCredentials, (c) => sameConnection(c, connection))
      ),
  }

  return {
    repo,
    layer: Layer.succeed(OAuthRepository, repo),
    /** Writes a connection's API session the way a code exchange does. */
    storeSession: (creds: ConnectionApiCredentials) => replaceSession(creds),
    getState: () => ({
      clients,
      authCodes,
      accessTokens,
      refreshTokens,
      rotatedRefreshTokens,
      apiCredentials,
    }),
  }
}
