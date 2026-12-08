import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { apiFailure } from '@lily/mcp/__tests__/mocks/api-error'
import { signApiJwt } from '@lily/mcp/__tests__/mocks/api-jwt'
import { createInMemoryOAuthRepository } from '@lily/mcp/__tests__/mocks/oauth-repository'
import type { ApiClient } from '@lily/mcp/api-client'
import { Target } from '@lily/mcp/auth/challenge'
import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
import type {
  AccessToken,
  AuthorizationCode,
  ConnectionKey,
  OAuthRepository,
  RefreshToken,
} from '@lily/mcp/auth/oauth-repository'
import { OAuthService, OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import {
  ApiSessionRenewals,
  admit,
  authorizeCall,
  Connection,
} from '@lily/mcp/auth/resolve-user'
import { failureOf } from '@lily/shared/testing'
import {
  Array,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  pipe,
  Result,
} from 'effect'
import { HttpServerRequest } from 'effect/http'
import { beforeEach, describe, expect, it } from 'vitest'

const REQUESTER = HttpServerRequest.fromWeb(
  new Request('http://localhost:3001/oauth/authorize')
)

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
            apiSession: { apiJwt: 'api-jwt', apiRefreshToken: 'api-refresh' },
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
              apiSession: {
                apiJwt: 'api-jwt',
                apiRefreshToken: 'api-refresh',
              },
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
        apiSession: Option.none(),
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
        apiSession: Option.none(),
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
        apiSession: Option.none(),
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
    it('should revoke an access token', async () => {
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
          yield* service.revokeToken('revoke-me')
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(repoMock.getState().accessTokens).toHaveLength(0)
    })

    it('should revoke a refresh token', async () => {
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
          yield* service.revokeToken('revoke-refresh')
        }).pipe(Effect.provide(serviceLayer))
      )

      expect(repoMock.getState().refreshTokens).toHaveLength(0)
    })

    it('should succeed silently for non-existent token (RFC 7009)', async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          yield* service.revokeToken('doesnt-exist')
        }).pipe(Effect.provide(serviceLayer))
      )

      // Should not throw
    })
  })

  describe('API sessions per connection', () => {
    const HOUR = 3600
    const READ = ['plants:read']
    const READ_WRITE = ['plants:read', 'plants:write']

    const READ_ONLY = { userId: 'user-1', clientId: 'client-read' }
    const EVERYTHING = { userId: 'user-1', clientId: 'client-all' }
    const NEVER_SIGNED_IN = { userId: 'user-1', clientId: 'client-new' }
    const CHATGPT = { userId: 'user-1', clientId: 'client-chatgpt' }

    const VERIFIER = 'test-verifier-string-that-is-long-enough-for-pkce'

    type Renewal = ReturnType<ApiClient['Service']['refreshToken']>
    let refreshCalls: string[] = []
    let renewWith: (refreshToken: string) => Renewal

    /** The API renews a session with the scopes `scopes`. */
    const renewAs =
      (scopes: ReadonlyArray<string> | null) => (refreshToken: string) =>
        Effect.promise(() => signApiJwt({ scopes })).pipe(
          Effect.map((accessToken) => ({
            accessToken,
            refreshToken: `${refreshToken}-next`,
            expiresIn: 900,
          }))
        )

    const connect = (
      token: string,
      connection: ConnectionKey,
      scopes: ReadonlyArray<string>
    ) =>
      repoMock.getState().accessTokens.push({
        token,
        ...connection,
        scopes,
        expiresAt: new Date(Date.now() + HOUR * 1000),
      })

    const run = <A, E>(
      effect: Effect.Effect<
        A,
        E,
        OAuthService | OAuthRepository | ApiClient | ApiSessionRenewals
      >
    ) =>
      Effect.runPromise(
        effect.pipe(
          Effect.provide(
            ApiSessionRenewals.layer.pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  serviceLayer,
                  repoMock.layer,
                  createMockApiClient({
                    refreshToken: (refreshToken) =>
                      Effect.suspend(() => {
                        refreshCalls.push(refreshToken)
                        return renewWith(refreshToken)
                      }),
                  })
                )
              )
            )
          )
        )
      )

    const LIST_PLANTS = Target.Tool({
      name: 'list_plants',
      scope: 'plants:read',
    })
    const CARE_PLANT = Target.Tool({
      name: 'care_plant',
      scope: 'plants:write',
    })

    const admitCall = (token: string, target = LIST_PLANTS) =>
      admit(`Bearer ${token}`, Effect.succeed([target]))

    const apiJwtOf = (
      admission: Effect.Success<ReturnType<typeof admitCall>>
    ) =>
      admission._tag === 'Admitted'
        ? pipe(
            admission.connection.apiJwt,
            Option.flatMap(Result.getSuccess),
            Option.getOrNull
          )
        : admission.challenge._tag

    const sessionOf = (connection: ConnectionKey) =>
      Array.findFirst(
        repoMock.getState().apiCredentials,
        (c) =>
          c.userId === connection.userId && c.clientId === connection.clientId
      )

    const pkceChallenge = async () => {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(VERIFIER)
      )
      return btoa(String.fromCharCode(...new Uint8Array(digest)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '')
    }

    /** The code a sign-in of `connection` leaves, with the API session it obtained. */
    const authorize = async (
      connection: ConnectionKey,
      scopes: ReadonlyArray<string>,
      apiSession: { apiJwt: string; apiRefreshToken: string }
    ) => {
      const codeChallenge = await pkceChallenge()
      return run(
        Effect.gen(function* () {
          const service = yield* OAuthService
          return yield* service.createAuthorizationCode({
            ...connection,
            redirectUri: 'http://localhost:3000/callback',
            codeChallenge,
            scopes,
            apiSession,
          })
        })
      )
    }

    const exchange = (
      code: string,
      connection: ConnectionKey,
      codeVerifier = VERIFIER
    ) =>
      Effect.gen(function* () {
        const service = yield* OAuthService
        return yield* service.exchangeAuthorizationCode({
          code,
          clientId: connection.clientId,
          codeVerifier,
        })
      })

    let readJwt: string
    let allJwt: string

    beforeEach(async () => {
      refreshCalls = []
      renewWith = renewAs(READ)
      readJwt = await signApiJwt({ scopes: READ })
      allJwt = await signApiJwt({ scopes: READ_WRITE })
      connect('token-read', READ_ONLY, READ)
      connect('token-all', EVERYTHING, READ_WRITE)
      connect('token-new', NEVER_SIGNED_IN, READ)
      repoMock.storeSession({
        ...READ_ONLY,
        apiJwt: readJwt,
        apiRefreshToken: 'refresh-read',
      })
      repoMock.storeSession({
        ...EVERYTHING,
        apiJwt: allJwt,
        apiRefreshToken: 'refresh-all',
      })
    })

    it('gives each connection of one user its own API session', async () => {
      expect(apiJwtOf(await run(admitCall('token-read')))).toBe(readJwt)
      expect(apiJwtOf(await run(admitCall('token-all')))).toBe(allJwt)
      expect(refreshCalls).toEqual([])
    })

    it('asks a connection without its own session to sign in again, even when another client of the user has one', async () => {
      expect(apiJwtOf(await run(admitCall('token-new')))).toBe('Challenge401')
    })

    it('reads a session whose JWT payload carries base64url characters', async () => {
      const tildeJwt = await signApiJwt({
        email: 'a~b@example.com',
        scopes: READ,
      })
      expect(tildeJwt.split('.')[1]).toMatch(/[-_]/)
      repoMock.storeSession({
        ...READ_ONLY,
        apiJwt: tildeJwt,
        apiRefreshToken: 'refresh-read',
      })

      expect(apiJwtOf(await run(admitCall('token-read')))).toBe(tildeJwt)
      expect(refreshCalls).toEqual([])
    })

    describe('a batch that mixes a call the token covers with one it does not', () => {
      const MIXED = [LIST_PLANTS, CARE_PLANT]
      const admitBatch = (token: string, targets: ReadonlyArray<Target>) =>
        admit(`Bearer ${token}`, Effect.succeed(targets))
      const tagOf = (
        admission: Effect.Success<ReturnType<typeof admitBatch>>
      ) =>
        admission._tag === 'Refused' ? admission.challenge._tag : 'Admitted'

      it('refuses the uncovered call alone with the 403 and no API call', async () => {
        expect(tagOf(await run(admitBatch('token-new', [CARE_PLANT])))).toBe(
          'Challenge403'
        )
        expect(refreshCalls).toEqual([])
      })

      // The batch reads the session before it answers, so a connection with
      // no session signs in first and then steps up.
      it('asks a connection without a session to sign in first', async () => {
        expect(tagOf(await run(admitBatch('token-new', MIXED)))).toBe(
          'Challenge401'
        )
      })

      it('renews an expired session, then refuses with the 403', async () => {
        repoMock.storeSession({
          ...READ_ONLY,
          apiJwt: await signApiJwt({ scopes: READ, expiresIn: -60 }),
          apiRefreshToken: 'refresh-read',
        })

        expect(tagOf(await run(admitBatch('token-read', MIXED)))).toBe(
          'Challenge403'
        )
        expect(refreshCalls).toEqual(['refresh-read'])
      })
    })

    it('asks to sign in again when the session names a scope the server does not know, rather than keep the scopes it knows', async () => {
      repoMock.storeSession({
        ...READ_ONLY,
        apiJwt: await signApiJwt({ scopes: ['plants:read', 'plants:admin'] }),
        apiRefreshToken: 'refresh-read',
      })

      expect(apiJwtOf(await run(admitCall('token-read')))).toBe('Challenge401')
      expect(refreshCalls).toEqual([])
    })

    describe('a new authorization of the client', () => {
      it('replaces the session only when its code is exchanged', async () => {
        const narrowJwt = await signApiJwt({ scopes: READ })
        const code = await authorize(EVERYTHING, READ, {
          apiJwt: narrowJwt,
          apiRefreshToken: 'refresh-narrow',
        })

        expect(sessionOf(EVERYTHING)).toEqual(
          Option.some({
            ...EVERYTHING,
            apiJwt: allJwt,
            apiRefreshToken: 'refresh-all',
          })
        )

        const tokens = await run(exchange(code, EVERYTHING))

        expect(tokens.scope).toBe('plants:read')
        expect(sessionOf(EVERYTHING)).toEqual(
          Option.some({
            ...EVERYTHING,
            apiJwt: narrowJwt,
            apiRefreshToken: 'refresh-narrow',
          })
        )
        expect(sessionOf(READ_ONLY)).toEqual(
          Option.some({
            ...READ_ONLY,
            apiJwt: readJwt,
            apiRefreshToken: 'refresh-read',
          })
        )
      })

      it('leaves the session alone when the code exchange fails', async () => {
        const code = await authorize(EVERYTHING, READ, {
          apiJwt: readJwt,
          apiRefreshToken: 'refresh-narrow',
        })

        const exit = await Effect.runPromiseExit(
          exchange(code, EVERYTHING, 'a-wrong-verifier').pipe(
            Effect.provide(serviceLayer)
          )
        )

        expect(failureOf(exit)).toMatchObject({
          _tag: 'OAuthError',
          error_description: 'PKCE verification failed',
        })
        expect(Option.map(sessionOf(EVERYTHING), (s) => s.apiJwt)).toEqual(
          Option.some(allJwt)
        )
      })

      it('challenges an older token for a scope it holds and the narrowed session does not', async () => {
        const code = await authorize(EVERYTHING, READ, {
          apiJwt: readJwt,
          apiRefreshToken: 'refresh-narrow',
        })
        await run(exchange(code, EVERYTHING))

        const write = await run(admitCall('token-all', CARE_PLANT))
        const read = await run(admitCall('token-all', LIST_PLANTS))

        expect(write).toMatchObject({
          _tag: 'Refused',
          challenge: {
            _tag: 'Challenge403',
            scope: ['plants:read', 'plants:write'],
            description:
              'The care_plant tool needs the plants:write scope, which the Lily session of this connection does not carry.',
          },
        })
        expect(apiJwtOf(read)).toBe(readJwt)
      })

      it('gives a client signed in with its metadata document the challenge in the tool result', async () => {
        const DOCUMENT_CLIENT = {
          userId: 'user-1',
          clientId: 'https://chatgpt.com/oauth/client.json',
        }
        repoMock.getState().clients.push({
          client_id: DOCUMENT_CLIENT.clientId,
          redirect_uris: [],
        })
        connect('token-document', DOCUMENT_CLIENT, READ)

        const admission = await run(admitCall('token-document', CARE_PLANT))
        if (admission._tag !== 'Admitted') {
          throw new Error(`Expected Admitted, got ${admission._tag}`)
        }
        const access = await Effect.runPromise(
          authorizeCall(CARE_PLANT).pipe(
            Effect.provideService(Connection, admission.connection)
          )
        )

        expect(failureOf(access)).toMatchObject({
          _tag: 'MetaChallenge',
          scope: ['plants:read', 'plants:write'],
        })
      })

      it('gives ChatGPT the challenge in the tool result for a scope the narrowed session does not carry', async () => {
        repoMock.getState().clients.push({
          client_id: CHATGPT.clientId,
          redirect_uris: [
            'https://chatgpt.com/connector_platform_oauth_redirect',
          ],
        })
        connect('token-chatgpt', CHATGPT, READ_WRITE)
        repoMock.storeSession({
          ...CHATGPT,
          apiJwt: readJwt,
          apiRefreshToken: 'refresh-chatgpt',
        })

        const admission = await run(admitCall('token-chatgpt', CARE_PLANT))
        if (admission._tag !== 'Admitted') {
          throw new Error(`Expected Admitted, got ${admission._tag}`)
        }
        const access = await Effect.runPromise(
          authorizeCall(CARE_PLANT).pipe(
            Effect.provideService(Connection, admission.connection)
          )
        )

        expect(failureOf(access)).toMatchObject({
          _tag: 'MetaChallenge',
          scope: ['plants:read', 'plants:write'],
        })
      })
    })

    describe('renewing an expired session', () => {
      beforeEach(async () => {
        repoMock.storeSession({
          ...READ_ONLY,
          apiJwt: await signApiJwt({ scopes: READ, expiresIn: -60 }),
          apiRefreshToken: 'refresh-read',
        })
      })

      it('renews with the refresh token of the token client and leaves the other connection alone', async () => {
        const admission = await run(admitCall('token-read'))

        expect(refreshCalls).toEqual(['refresh-read'])
        const renewed = Option.getOrThrow(sessionOf(READ_ONLY))
        expect(renewed.apiRefreshToken).toBe('refresh-read-next')
        expect(apiJwtOf(admission)).toBe(renewed.apiJwt)
        expect(sessionOf(EVERYTHING)).toEqual(
          Option.some({
            ...EVERYTHING,
            apiJwt: allJwt,
            apiRefreshToken: 'refresh-all',
          })
        )
      })

      it.each([
        ['an app token', null],
        ['wider scopes', READ_WRITE],
      ])(
        'signs in again and keeps nothing when the API renews it as %s',
        async (_, scopes) => {
          renewWith = renewAs(scopes)

          const admission = await run(admitCall('token-read'))

          expect(admission).toMatchObject({
            _tag: 'Refused',
            challenge: { _tag: 'Challenge401' },
          })
          expect(
            Option.map(sessionOf(READ_ONLY), (s) => s.apiRefreshToken)
          ).toEqual(Option.some('refresh-read'))
        }
      )

      it('keeps a step-up whose code is exchanged while a renewal of the old session is in flight', async () => {
        const stepUpJwt = await signApiJwt({ scopes: READ_WRITE })
        const code = await authorize(READ_ONLY, READ_WRITE, {
          apiJwt: stepUpJwt,
          apiRefreshToken: 'refresh-step-up',
        })

        const outcome = await run(
          Effect.gen(function* () {
            const started = yield* Deferred.make<void>()
            const release = yield* Deferred.make<void>()
            renewWith = (refreshToken) =>
              Deferred.succeed(started, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(renewAs(READ)(refreshToken))
              )

            const call = yield* Effect.forkChild(admitCall('token-read'))
            yield* Deferred.await(started)
            yield* exchange(code, READ_ONLY)
            yield* Deferred.succeed(release, undefined)
            return yield* Fiber.join(call)
          })
        )

        expect(sessionOf(READ_ONLY)).toEqual(
          Option.some({
            ...READ_ONLY,
            apiJwt: stepUpJwt,
            apiRefreshToken: 'refresh-step-up',
          })
        )
        expect(apiJwtOf(outcome)).toBe(stepUpJwt)
      })

      it('decides on the scopes of a narrowing exchange that replaced the session while a renewal was in flight', async () => {
        repoMock.storeSession({
          ...EVERYTHING,
          apiJwt: await signApiJwt({ scopes: READ_WRITE, expiresIn: -60 }),
          apiRefreshToken: 'refresh-all',
        })
        renewWith = renewAs(READ_WRITE)
        const narrowJwt = await signApiJwt({ scopes: READ })
        const code = await authorize(EVERYTHING, READ, {
          apiJwt: narrowJwt,
          apiRefreshToken: 'refresh-narrow',
        })

        const outcome = await run(
          Effect.gen(function* () {
            const started = yield* Deferred.make<void>()
            const release = yield* Deferred.make<void>()
            renewWith = (refreshToken) =>
              Deferred.succeed(started, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(renewAs(READ_WRITE)(refreshToken))
              )

            const call = yield* Effect.forkChild(
              admitCall('token-all', CARE_PLANT)
            )
            yield* Deferred.await(started)
            yield* exchange(code, EVERYTHING)
            yield* Deferred.succeed(release, undefined)
            return yield* Fiber.join(call)
          })
        )

        expect(outcome).toMatchObject({
          _tag: 'Refused',
          challenge: {
            _tag: 'Challenge403',
            scope: ['plants:read', 'plants:write'],
            description:
              'The care_plant tool needs the plants:write scope, which the Lily session of this connection does not carry.',
          },
        })
        expect(Option.map(sessionOf(EVERYTHING), (s) => s.apiJwt)).toEqual(
          Option.some(narrowJwt)
        )
      })

      it('asks to sign in again when the session another write stored during a renewal has expired too', async () => {
        const otherExpired = await signApiJwt({ scopes: READ, expiresIn: -60 })

        const outcome = await run(
          Effect.gen(function* () {
            const started = yield* Deferred.make<void>()
            const release = yield* Deferred.make<void>()
            renewWith = (refreshToken) =>
              Deferred.succeed(started, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(renewAs(READ)(refreshToken))
              )

            const call = yield* Effect.forkChild(admitCall('token-read'))
            yield* Deferred.await(started)
            repoMock.storeSession({
              ...READ_ONLY,
              apiJwt: otherExpired,
              apiRefreshToken: 'refresh-other',
            })
            yield* Deferred.succeed(release, undefined)
            return yield* Fiber.join(call)
          })
        )

        expect(apiJwtOf(outcome)).toBe('Challenge401')
        expect(refreshCalls).toEqual(['refresh-read'])
        expect(
          Option.map(sessionOf(READ_ONLY), (s) => s.apiRefreshToken)
        ).toEqual(Option.some('refresh-other'))
      })

      /**
       * Runs `admissions` at once while the API holds every renewal, and
       * answers them only once every admission has had time to start its own.
       */
      const concurrently = <A, E, R>(
        admissions: ReadonlyArray<Effect.Effect<A, E, R>>,
        renew = renewAs(READ)
      ) =>
        Effect.gen(function* () {
          const started = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          renewWith = (refreshToken) =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.andThen(renew(refreshToken))
            )

          const calls = yield* Effect.forkChild(
            Effect.all(admissions, { concurrency: 'unbounded' })
          )
          yield* Deferred.await(started)
          yield* Effect.sleep('50 millis')
          yield* Deferred.succeed(release, undefined)
          return yield* Fiber.join(calls)
        })

      it('renews once for calls that arrive together, and every call uses the renewed session', async () => {
        const outcome = await run(
          concurrently(Array.replicate(admitCall('token-read'), 4))
        )

        expect(refreshCalls).toEqual(['refresh-read'])
        const stored = Option.getOrThrow(sessionOf(READ_ONLY))
        expect(stored.apiRefreshToken).toBe('refresh-read-next')
        expect(Array.map(outcome, apiJwtOf)).toEqual(
          Array.replicate(stored.apiJwt, 4)
        )
      })

      it('renews again on the next call after a renewal the API failed', async () => {
        const [failed, renewed] = await run(
          Effect.gen(function* () {
            renewWith = () => apiFailure(503)
            const failed = yield* admitCall('token-read')
            renewWith = renewAs(READ)
            const renewed = yield* admitCall('token-read')
            return [failed, renewed] as const
          })
        )

        expect(refreshCalls).toEqual(['refresh-read', 'refresh-read'])
        expect(
          failed._tag === 'Admitted'
            ? pipe(
                failed.connection.apiJwt,
                Option.flatMap(Result.getFailure),
                Option.map((error) => error.statusCode)
              )
            : failed.challenge._tag
        ).toEqual(Option.some(503))
        expect(apiJwtOf(renewed)).toBe(
          Option.getOrThrow(sessionOf(READ_ONLY)).apiJwt
        )
      })

      it('renews two connections of one user on their own, even at once', async () => {
        repoMock.storeSession({
          ...EVERYTHING,
          apiJwt: await signApiJwt({ scopes: READ_WRITE, expiresIn: -60 }),
          apiRefreshToken: 'refresh-all',
        })
        const outcome = await run(
          concurrently(
            [
              admitCall('token-read'),
              admitCall('token-read'),
              admitCall('token-all'),
            ],
            (refreshToken) =>
              renewAs(refreshToken === 'refresh-all' ? READ_WRITE : READ)(
                refreshToken
              )
          )
        )

        expect([...refreshCalls].sort()).toEqual([
          'refresh-all',
          'refresh-read',
        ])
        const readSession = Option.getOrThrow(sessionOf(READ_ONLY))
        const allSession = Option.getOrThrow(sessionOf(EVERYTHING))
        expect(readSession.apiRefreshToken).toBe('refresh-read-next')
        expect(allSession.apiRefreshToken).toBe('refresh-all-next')
        expect(Array.map(outcome, apiJwtOf)).toEqual([
          readSession.apiJwt,
          readSession.apiJwt,
          allSession.apiJwt,
        ])
      })
    })
  })
})
