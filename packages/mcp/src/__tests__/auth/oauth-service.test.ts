import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import type { ApiClient } from '@lily/mcp/api-client'
import { Target } from '@lily/mcp/auth/challenge'
import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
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
import { OAuthService, OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { admit, refreshApiJwtIfNeeded } from '@lily/mcp/auth/resolve-user'
import { failureOf } from '@lily/shared/testing'
import { Array, DateTime, Effect, Layer, Option, pipe, Result } from 'effect'
import { HttpServerRequest } from 'effect/http'
import { beforeEach, describe, expect, it } from 'vitest'

const REQUESTER = HttpServerRequest.fromWeb(
  new Request('http://localhost:3001/oauth/authorize')
)

const sameConnection = (a: ConnectionKey, b: ConnectionKey) =>
  a.userId === b.userId && a.clientId === b.clientId

const createInMemoryOAuthRepository = () => {
  const clients: OAuthClient[] = []
  let authCodes: AuthorizationCode[] = []
  let accessTokens: AccessToken[] = []
  let refreshTokens: RefreshToken[] = []
  let apiCredentials: ConnectionApiCredentials[] = []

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

    saveAccessToken: (token) =>
      Effect.sync(() => {
        accessTokens.push(token)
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

    saveRefreshToken: (token) =>
      Effect.sync(() => {
        refreshTokens.push(token)
      }),

    getRefreshToken: (token) =>
      Effect.succeed(Array.findFirst(refreshTokens, (t) => t.token === token)),

    revokeRefreshToken: (token) =>
      Effect.sync(() => {
        refreshTokens = Array.filter(refreshTokens, (t) => t.token !== token)
      }),

    consumeRefreshToken: (token) =>
      Effect.sync(() => {
        const found = pipe(
          Array.findFirst(refreshTokens, (t) => t.token === token),
          Option.match({
            onNone: () => Option.none(),
            onSome: (t) => {
              refreshTokens = Array.filter(
                refreshTokens,
                (rt) => rt.token !== token
              )
              return Option.some(t)
            },
          })
        )
        return found
      }),

    upsertConnectionApiCredentials: (creds) =>
      Effect.sync(() => {
        apiCredentials = pipe(
          Array.filter(apiCredentials, (c) => !sameConnection(c, creds)),
          Array.append(creds)
        )
      }),

    getConnectionApiCredentials: (connection) =>
      Effect.sync(() =>
        Array.findFirst(apiCredentials, (c) => sameConnection(c, connection))
      ),
  }

  return {
    layer: Layer.succeed(OAuthRepository, repo),
    getState: () => ({
      clients,
      authCodes,
      accessTokens,
      refreshTokens,
      apiCredentials,
    }),
  }
}

describe('OAuthService', () => {
  let repoMock: ReturnType<typeof createInMemoryOAuthRepository>
  let serviceLayer: Layer.Layer<OAuthService>

  beforeEach(() => {
    repoMock = createInMemoryOAuthRepository()
    serviceLayer = OAuthServiceLive.pipe(
      Layer.provide(Layer.mock(ClientMetadata)({})),
      Layer.provide(repoMock.layer)
    )
  })

  describe('getClient / registerClient', () => {
    it('should return None for non-existent client', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.getClient('nonexistent', REQUESTER)
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(Option.isNone(result)).toBe(true)
    })

    it('should register and retrieve a client', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          const registered = yield* service.registerClient({
            redirect_uris: ['http://localhost:3000/callback'],
            client_name: 'Test App',
          })
          const found = yield* service.getClient(
            registered.client_id,
            REQUESTER
          )
          return { registered, found }
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(result.registered.client_id).toBeDefined()
      expect(result.registered.client_name).toBe('Test App')
      expect(Option.isSome(result.found)).toBe(true)
    })
  })

  describe('createAuthorizationCode', () => {
    it('should create an authorization code', async () => {
      const code = await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.createAuthorizationCode({
            clientId: 'client-1',
            userId: 'user-1',
            redirectUri: 'http://localhost:3000/callback',
            codeChallenge: 'test-challenge',
            scopes: ['plants:read'],
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(code).toBeDefined()
      expect(typeof code).toBe('string')
      expect(repoMock.getState().authCodes).toHaveLength(1)
      expect(repoMock.getState().clients).toEqual([])
    })

    it('keeps one client row per metadata document URL, which its codes reference', async () => {
      const clientId = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
      await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          for (const userId of ['user-1', 'user-2']) {
            yield* service.createAuthorizationCode({
              clientId,
              userId,
              redirectUri: 'https://claude.ai/api/mcp/auth_callback',
              codeChallenge: 'test-challenge',
              scopes: ['plants:read'],
            })
          }
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(repoMock.getState().clients).toEqual([
        { client_id: clientId, redirect_uris: [] },
      ])
      expect(repoMock.getState().authCodes).toHaveLength(2)
    })
  })

  describe('exchangeAuthorizationCode', () => {
    it('should fail for non-existent code', async () => {
      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.exchangeAuthorizationCode({
            code: 'bad-code',
            clientId: 'client-1',
            codeVerifier: 'verifier',
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'OAuthError',
        error: 'invalid_grant',
        error_description: 'Authorization code not found or already used',
      })
    })

    it('should fail for expired authorization code', async () => {
      const expiredCode: AuthorizationCode = {
        authorizationCode: 'expired-code',
        clientId: 'client-1',
        userId: 'user-1',
        redirectUri: 'http://localhost:3000/callback',
        codeChallenge: 'challenge',
        scopes: ['plants:read'],
        expiresAt: new Date('2020-01-01'),
      }
      repoMock.getState().authCodes.push(expiredCode)

      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.exchangeAuthorizationCode({
            code: 'expired-code',
            clientId: 'client-1',
            codeVerifier: 'verifier',
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'OAuthError',
        error: 'invalid_grant',
        error_description: 'Authorization code expired',
      })
    })

    it('should fail for client mismatch', async () => {
      const futureDate = new Date()
      futureDate.setHours(futureDate.getHours() + 1)

      const authCode: AuthorizationCode = {
        authorizationCode: 'valid-code',
        clientId: 'client-1',
        userId: 'user-1',
        redirectUri: 'http://localhost:3000/callback',
        codeChallenge: 'challenge',
        scopes: ['plants:read'],
        expiresAt: futureDate,
      }
      repoMock.getState().authCodes.push(authCode)

      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.exchangeAuthorizationCode({
            code: 'valid-code',
            clientId: 'wrong-client',
            codeVerifier: 'verifier',
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'OAuthError',
        error: 'invalid_grant',
        error_description: 'Client mismatch',
      })
    })

    it('should consume the auth code (single use)', async () => {
      const futureDate = new Date()
      futureDate.setHours(futureDate.getHours() + 1)

      const verifier = 'test-verifier-string-that-is-long-enough-for-pkce'
      const encoder = new TextEncoder()
      const digest = await crypto.subtle.digest(
        'SHA-256',
        encoder.encode(verifier)
      )
      const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '')

      const authCode: AuthorizationCode = {
        authorizationCode: 'single-use-code',
        clientId: 'client-1',
        userId: 'user-1',
        redirectUri: 'http://localhost:3000/callback',
        codeChallenge: challenge,
        scopes: ['plants:read'],
        expiresAt: futureDate,
      }
      repoMock.getState().authCodes.push(authCode)

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.exchangeAuthorizationCode({
            code: 'single-use-code',
            clientId: 'client-1',
            codeVerifier: verifier,
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(result.access_token).toBeDefined()
      expect(result.refresh_token).toBeDefined()
      expect(result.token_type).toBe('Bearer')
      expect(result.expires_in).toBeGreaterThan(0)

      // Second exchange should fail (code consumed)
      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.exchangeAuthorizationCode({
            code: 'single-use-code',
            clientId: 'client-1',
            codeVerifier: verifier,
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'OAuthError',
        error: 'invalid_grant',
        error_description: 'Authorization code not found or already used',
      })
    })
  })

  describe('validateBearerToken', () => {
    it('should fail for non-existent token', async () => {
      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.validateBearerToken('bad-token')
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(failureOf(exit)._tag).toBe('AccessTokenNotFound')
    })

    it('should fail for expired access token', async () => {
      const expiredToken: AccessToken = {
        token: 'expired-access',
        clientId: 'client-1',
        userId: 'user-1',
        scopes: ['plants:read'],
        expiresAt: new Date('2020-01-01'),
      }
      repoMock.getState().accessTokens.push(expiredToken)

      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.validateBearerToken('expired-access')
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(failureOf(exit)._tag).toBe('AccessTokenExpired')
    })

    it('should return userId and scopes for valid token', async () => {
      const futureDate = new Date()
      futureDate.setHours(futureDate.getHours() + 1)

      const validToken: AccessToken = {
        token: 'valid-access',
        clientId: 'client-1',
        userId: 'user-1',
        scopes: ['plants:read', 'plants:write'],
        expiresAt: futureDate,
      }
      repoMock.getState().accessTokens.push(validToken)

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.validateBearerToken('valid-access')
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(result.userId).toBe('user-1')
      expect(result.scopes).toEqual(['plants:read', 'plants:write'])
    })

    it('should revoke expired token on validation', async () => {
      const expiredToken: AccessToken = {
        token: 'expired-to-revoke',
        clientId: 'client-1',
        userId: 'user-1',
        scopes: ['plants:read'],
        expiresAt: new Date('2020-01-01'),
      }
      repoMock.getState().accessTokens.push(expiredToken)

      await Effect.runPromiseExit(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.validateBearerToken('expired-to-revoke')
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(
        Array.findFirst(
          repoMock.getState().accessTokens,
          (t) => t.token === 'expired-to-revoke'
        )
      ).toEqual(Option.none())
    })
  })

  describe('refreshAccessToken', () => {
    it('should fail for non-existent refresh token', async () => {
      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.refreshAccessToken({
            refreshToken: 'bad-refresh',
            clientId: 'client-1',
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'OAuthError',
        error: 'invalid_grant',
        error_description: 'Refresh token not found',
      })
    })

    it('should fail for expired refresh token', async () => {
      const expiredRefresh: RefreshToken = {
        token: 'expired-refresh',
        clientId: 'client-1',
        userId: 'user-1',
        scopes: ['plants:read'],
        expiresAt: new Date('2020-01-01'),
      }
      repoMock.getState().refreshTokens.push(expiredRefresh)

      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.refreshAccessToken({
            refreshToken: 'expired-refresh',
            clientId: 'client-1',
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'OAuthError',
        error: 'invalid_grant',
        error_description: 'Refresh token expired',
      })
    })

    it('should fail for client mismatch', async () => {
      const futureDate = new Date()
      futureDate.setDate(futureDate.getDate() + 30)

      const refreshToken: RefreshToken = {
        token: 'valid-refresh',
        clientId: 'client-1',
        userId: 'user-1',
        scopes: ['plants:read'],
        expiresAt: futureDate,
      }
      repoMock.getState().refreshTokens.push(refreshToken)

      const exit = await Effect.runPromiseExit(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.refreshAccessToken({
            refreshToken: 'valid-refresh',
            clientId: 'wrong-client',
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'OAuthError',
        error: 'invalid_grant',
        error_description: 'Client mismatch',
      })
    })

    it('should issue new tokens and revoke old refresh token', async () => {
      const futureDate = new Date()
      futureDate.setDate(futureDate.getDate() + 30)

      const refreshToken: RefreshToken = {
        token: 'old-refresh',
        clientId: 'client-1',
        userId: 'user-1',
        scopes: ['plants:read', 'plants:write'],
        expiresAt: futureDate,
      }
      repoMock.getState().refreshTokens.push(refreshToken)

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.refreshAccessToken({
            refreshToken: 'old-refresh',
            clientId: 'client-1',
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(result.access_token).toBeDefined()
      expect(result.refresh_token).toBeDefined()
      expect(result.token_type).toBe('Bearer')
      expect(result.scope).toBe('plants:read plants:write')

      expect(
        Array.findFirst(
          repoMock.getState().refreshTokens,
          (t) => t.token === 'old-refresh'
        )
      ).toEqual(Option.none())

      expect(repoMock.getState().accessTokens).toHaveLength(1)
      expect(repoMock.getState().refreshTokens).toHaveLength(1)
    })
  })

  describe('revokeToken', () => {
    it('should revoke access token with hint', async () => {
      const futureDate = new Date()
      futureDate.setHours(futureDate.getHours() + 1)

      repoMock.getState().accessTokens.push({
        token: 'revoke-me',
        clientId: 'client-1',
        userId: 'user-1',
        scopes: ['plants:read'],
        expiresAt: futureDate,
      })

      await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          yield* service.revokeToken({
            token: 'revoke-me',
            token_type_hint: 'access_token',
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(repoMock.getState().accessTokens).toHaveLength(0)
    })

    it('should revoke refresh token with hint', async () => {
      const futureDate = new Date()
      futureDate.setDate(futureDate.getDate() + 30)

      repoMock.getState().refreshTokens.push({
        token: 'revoke-refresh',
        clientId: 'client-1',
        userId: 'user-1',
        scopes: ['plants:read'],
        expiresAt: futureDate,
      })

      await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          yield* service.revokeToken({
            token: 'revoke-refresh',
            token_type_hint: 'refresh_token',
          })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(repoMock.getState().refreshTokens).toHaveLength(0)
    })

    it('should try both token types without hint', async () => {
      const futureDate = new Date()
      futureDate.setHours(futureDate.getHours() + 1)

      repoMock.getState().accessTokens.push({
        token: 'unknown-type',
        clientId: 'client-1',
        userId: 'user-1',
        scopes: ['plants:read'],
        expiresAt: futureDate,
      })

      await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          yield* service.revokeToken({ token: 'unknown-type' })
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(repoMock.getState().accessTokens).toHaveLength(0)
    })

    it('should succeed silently for non-existent token (RFC 7009)', async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          yield* service.revokeToken({ token: 'doesnt-exist' })
        }).pipe(Effect.provide(serviceLayer))
      )

      // Should not throw
    })
  })

  describe('API sessions per connection', () => {
    const HOUR = 3600
    const NOW = Math.floor(Date.now() / 1000)

    // An API JWT as the API signs it, with the claims the server reads.
    const apiJwt = (name: string, scope: string, expiresIn = HOUR) =>
      `h.${btoa(
        JSON.stringify({
          name,
          scope,
          exp: NOW + expiresIn,
        })
      )}.s`

    const READ_ONLY = { userId: 'user-1', clientId: 'client-read' }
    const EVERYTHING = { userId: 'user-1', clientId: 'client-all' }
    const NEVER_SIGNED_IN = { userId: 'user-1', clientId: 'client-new' }

    const refreshCalls: string[] = []

    const connect = (
      token: string,
      connection: { userId: string; clientId: string },
      scopes: readonly string[]
    ) =>
      repoMock.getState().accessTokens.push({
        token,
        ...connection,
        scopes,
        expiresAt: new Date(Date.now() + HOUR * 1000),
      })

    const storeSession = (
      connection: { userId: string; clientId: string },
      jwt: string,
      refresh: string
    ) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* OAuthRepository
          yield* repo.upsertConnectionApiCredentials({
            ...connection,
            apiJwt: jwt,
            apiRefreshToken: refresh,
          })
        }).pipe(Effect.provide(repoMock.layer))
      )

    const run = <A, E>(
      effect: Effect.Effect<A, E, OAuthService | OAuthRepository | ApiClient>
    ) =>
      Effect.runPromise(
        effect.pipe(
          Effect.provide(
            Layer.mergeAll(
              serviceLayer,
              repoMock.layer,
              createMockApiClient({
                // The API keeps the scopes of the refresh token it renews.
                refreshToken: (refreshToken) =>
                  Effect.sync(() => {
                    refreshCalls.push(refreshToken)
                    return {
                      accessToken: apiJwt(
                        `renewed-${refreshToken}`,
                        'plants:read'
                      ),
                      refreshToken: `${refreshToken}-next`,
                      expiresIn: 900,
                    }
                  }),
              })
            )
          )
        )
      )

    const apiJwtOfCall = (token: string) =>
      run(
        admit(
          `Bearer ${token}`,
          Effect.succeed([
            Target.Tool({ name: 'list_plants', scope: 'plants:read' }),
          ])
        )
      ).then((admission) =>
        admission._tag === 'Admitted'
          ? pipe(
              admission.connection.apiJwt,
              Option.flatMap(Result.getSuccess),
              Option.getOrNull
            )
          : admission.challenge._tag
      )

    beforeEach(async () => {
      refreshCalls.length = 0
      connect('token-read', READ_ONLY, ['plants:read'])
      connect('token-all', EVERYTHING, ['plants:read', 'plants:write'])
      connect('token-new', NEVER_SIGNED_IN, ['plants:read'])
      await storeSession(
        READ_ONLY,
        apiJwt('read', 'plants:read'),
        'refresh-read'
      )
      await storeSession(
        EVERYTHING,
        apiJwt('all', 'plants:read plants:write'),
        'refresh-all'
      )
    })

    it('gives each connection of one user its own API session', async () => {
      expect(await apiJwtOfCall('token-read')).toBe(
        apiJwt('read', 'plants:read')
      )
      expect(await apiJwtOfCall('token-all')).toBe(
        apiJwt('all', 'plants:read plants:write')
      )
    })

    it('asks a connection without its own session to sign in again, even when another client of the user has one', async () => {
      expect(await apiJwtOfCall('token-new')).toBe('Challenge401')
    })

    it('renews an expired session with that connection refresh token and leaves the other connection alone', async () => {
      await storeSession(
        READ_ONLY,
        apiJwt('read', 'plants:read', -60),
        'refresh-read'
      )

      await run(refreshApiJwtIfNeeded(READ_ONLY))

      expect(refreshCalls).toEqual(['refresh-read'])
      const sessions = repoMock.getState().apiCredentials
      expect(sessions).toHaveLength(2)
      expect(
        Array.findFirst(sessions, (c) => c.clientId === 'client-read')
      ).toEqual(
        Option.some({
          ...READ_ONLY,
          apiJwt: apiJwt('renewed-refresh-read', 'plants:read'),
          apiRefreshToken: 'refresh-read-next',
        })
      )
      expect(
        Array.findFirst(sessions, (c) => c.clientId === 'client-all')
      ).toEqual(
        Option.some({
          ...EVERYTHING,
          apiJwt: apiJwt('all', 'plants:read plants:write'),
          apiRefreshToken: 'refresh-all',
        })
      )
    })
  })
})
