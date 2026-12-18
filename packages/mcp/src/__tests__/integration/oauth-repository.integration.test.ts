import { DrizzleLive, PgLive } from '@lily/db'
import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { signApiJwt } from '@lily/mcp/__tests__/mocks/api-jwt'
import type { ApiClient } from '@lily/mcp/api-client'
import { Target } from '@lily/mcp/auth/challenge'
import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
import {
  type ApiSession,
  type ConnectionKey,
  OAuthRepository,
  OAuthRepositoryLive,
} from '@lily/mcp/auth/oauth-repository'
import { OAuthService, OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { ApiSessionRenewals, admit } from '@lily/mcp/auth/resolve-user'
import {
  Array,
  ConfigProvider,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  ManagedRuntime,
  Option,
  Result,
} from 'effect'
import * as SqlClient from 'effect/sql/SqlClient'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const READ = ['plants:read']
const READ_WRITE = ['plants:read', 'plants:write']
const HOUR_MS = 60 * 60 * 1000

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'OAuthRepositoryLive on Postgres',
  () => {
    const run = `oauth-repo-${Date.now()}`
    let userId = ''
    let otherUserId = ''
    let clients = 0

    type Renewal = ReturnType<ApiClient['Service']['refreshToken']>
    let renewWith: (refreshToken: string) => Renewal = () =>
      Effect.die(new Error('no renewal expected'))
    let refreshCalls: string[] = []

    const DbLive = Layer.mergeAll(DrizzleLive, PgLive).pipe(
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            DATABASE_URL: process.env.DATABASE_URL_TEST,
          })
        )
      )
    )
    const RepositoryLive = OAuthRepositoryLive.pipe(Layer.provideMerge(DbLive))
    const runtime = ManagedRuntime.make(
      ApiSessionRenewals.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            OAuthServiceLive.pipe(
              Layer.provide(Layer.mock(ClientMetadata)({})),
              Layer.provideMerge(RepositoryLive)
            ),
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

    /** A connection of the test user through a client registered for this test. */
    const newConnection = async (): Promise<ConnectionKey> => {
      clients += 1
      const clientId = `${run}-client-${clients}`
      await runtime.runPromise(
        Effect.gen(function* () {
          const repo = yield* OAuthRepository
          yield* repo.registerClient({
            client_id: clientId,
            redirect_uris: ['http://127.0.0.1/callback'],
          })
        })
      )
      return { userId, clientId }
    }

    let issued = 0
    /** Saves the tokens of one grant, the way the code exchange and the refresh grant do. */
    const issue = (
      connection: ConnectionKey,
      scopes: ReadonlyArray<string>,
      apiSession: Option.Option<ApiSession>
    ) =>
      Effect.gen(function* () {
        issued += 1
        const grant = issued
        const token = (kind: string) => ({
          ...connection,
          token: `${run}-${kind}-${grant}`,
          scopes,
          expiresAt: new Date(Date.now() + HOUR_MS),
        })
        const repo = yield* OAuthRepository
        yield* repo.saveIssuedTokens({
          accessToken: token('access'),
          refreshToken: token('refresh'),
          apiSession,
        })
        return {
          access: token('access').token,
          refresh: token('refresh').token,
        }
      })

    const sessionOf = (connection: ConnectionKey) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const repo = yield* OAuthRepository
          const stored = yield* repo.getConnectionApiCredentials(connection)
          return Option.map(stored, ({ apiJwt, apiRefreshToken }) => ({
            apiJwt,
            apiRefreshToken,
          }))
        })
      )

    const newUser = (email: string) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          const rows = yield* sql<{ id: string }>`
            INSERT INTO users (email, email_verified)
            VALUES (${email}, true)
            RETURNING id`
          return rows[0]?.id ?? ''
        })
      )

    beforeAll(async () => {
      userId = await newUser(`${run}@example.com`)
      otherUserId = await newUser(`${run}-other@example.com`)
    })

    afterAll(async () => {
      await runtime.runPromise(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient
          yield* sql`DELETE FROM oauth_clients WHERE client_id LIKE ${`${run}-%`}`
          yield* sql`DELETE FROM users WHERE id IN (${userId}, ${otherUserId})`
        })
      )
      await runtime.dispose()
    })

    it('stores exactly one of ten renewals that race on the same refresh token', async () => {
      const connection = await newConnection()
      await runtime.runPromise(
        issue(
          connection,
          READ,
          Option.some({ apiJwt: 'jwt-0', apiRefreshToken: 'refresh-0' })
        )
      )

      const wins = await runtime.runPromise(
        Effect.gen(function* () {
          const repo = yield* OAuthRepository
          return yield* Effect.all(
            Array.makeBy(10, (i) =>
              repo.renewConnectionApiCredentials(
                {
                  ...connection,
                  apiJwt: `jwt-race-${i}`,
                  apiRefreshToken: `refresh-race-${i}`,
                },
                'refresh-0'
              )
            ),
            { concurrency: 'unbounded' }
          )
        })
      )

      expect(Array.filter(wins, Boolean)).toHaveLength(1)
      const winner = wins.indexOf(true)
      expect(await sessionOf(connection)).toEqual(
        Option.some({
          apiJwt: `jwt-race-${winner}`,
          apiRefreshToken: `refresh-race-${winner}`,
        })
      )
    })

    it('never lets a renewal of a replaced session overwrite the step-up that replaced it', async () => {
      const connection = await newConnection()
      await runtime.runPromise(
        issue(
          connection,
          READ,
          Option.some({ apiJwt: 'jwt-0', apiRefreshToken: 'refresh-0' })
        )
      )
      await runtime.runPromise(
        issue(
          connection,
          READ_WRITE,
          Option.some({
            apiJwt: 'jwt-step-up',
            apiRefreshToken: 'refresh-step-up',
          })
        )
      )

      const stored = await runtime.runPromise(
        Effect.gen(function* () {
          const repo = yield* OAuthRepository
          return yield* repo.renewConnectionApiCredentials(
            {
              ...connection,
              apiJwt: 'jwt-stale',
              apiRefreshToken: 'refresh-stale',
            },
            'refresh-0'
          )
        })
      )

      expect(stored).toBe(false)
      expect(await sessionOf(connection)).toEqual(
        Option.some({
          apiJwt: 'jwt-step-up',
          apiRefreshToken: 'refresh-step-up',
        })
      )
    })

    it('parks the session on the code until it is consumed, once', async () => {
      const connection = await newConnection()
      const code = (name: string, apiSession: Option.Option<ApiSession>) => ({
        ...connection,
        authorizationCode: `${run}-${name}`,
        redirectUri: 'http://127.0.0.1/callback',
        codeChallenge: 'challenge',
        scopes: READ,
        expiresAt: new Date(Date.now() + HOUR_MS),
        apiSession,
      })

      const consumed = await runtime.runPromise(
        Effect.gen(function* () {
          const repo = yield* OAuthRepository
          yield* repo.saveAuthorizationCode(
            code(
              'parked',
              Option.some({
                apiJwt: 'jwt-parked',
                apiRefreshToken: 'refresh-parked',
              })
            )
          )
          yield* repo.saveAuthorizationCode(
            code('older-release', Option.none())
          )
          return {
            parked: yield* repo.consumeAuthorizationCode(`${run}-parked`),
            replay: yield* repo.consumeAuthorizationCode(`${run}-parked`),
            older: yield* repo.consumeAuthorizationCode(`${run}-older-release`),
          }
        })
      )

      expect(Option.map(consumed.parked, (c) => c.apiSession)).toEqual(
        Option.some(
          Option.some({
            apiJwt: 'jwt-parked',
            apiRefreshToken: 'refresh-parked',
          })
        )
      )
      expect(Option.isNone(consumed.replay)).toBe(true)
      expect(Option.map(consumed.older, (c) => c.apiSession)).toEqual(
        Option.some(Option.none())
      )
      expect(await sessionOf(connection)).toEqual(Option.none())
    })

    it('revokes a refresh token with the access tokens of its connection, and no others', async () => {
      const connection = await newConnection()
      const otherClient = await newConnection()
      const otherUser = { ...connection, userId: otherUserId }

      const remaining = await runtime.runPromise(
        Effect.gen(function* () {
          const repo = yield* OAuthRepository
          const revoked = yield* issue(connection, READ, Option.none())
          const sameConnection = yield* issue(connection, READ, Option.none())
          const ofOtherClient = yield* issue(otherClient, READ, Option.none())
          const ofOtherUser = yield* issue(otherUser, READ, Option.none())

          yield* repo.revokeRefreshTokenGrant(revoked.refresh)

          const accessKept = (token: string) =>
            Effect.map(repo.getAccessToken(token), Option.isSome)
          return {
            refreshToken: Option.isSome(
              yield* repo.getRefreshToken(revoked.refresh)
            ),
            accessTokens: yield* Effect.forEach(
              [revoked.access, sameConnection.access],
              accessKept
            ),
            otherClient: yield* accessKept(ofOtherClient.access),
            otherUser: yield* accessKept(ofOtherUser.access),
          }
        })
      )

      expect(remaining).toEqual({
        refreshToken: false,
        accessTokens: [false, false],
        otherClient: true,
        otherUser: true,
      })
    })

    /** What a client still holds after a revoke: true for each token that still works. */
    const stillWorks = (
      connection: ConnectionKey,
      tokens: { readonly access: string; readonly refresh: string }
    ) =>
      Effect.gen(function* () {
        const service = yield* OAuthService
        const works = <A, E>(effect: Effect.Effect<A, E>) =>
          Effect.map(Effect.exit(effect), Exit.isSuccess)
        return {
          access: yield* works(service.validateBearerToken(tokens.access)),
          refresh: yield* works(
            service.refreshAccessToken({
              refreshToken: tokens.refresh,
              clientId: connection.clientId,
            })
          ),
        }
      })

    it('ends the connection when the revoked refresh token was already rotated', async () => {
      const connection = await newConnection()

      const remaining = await runtime.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          const first = yield* issue(connection, READ, Option.none())
          const rotated = yield* service.refreshAccessToken({
            refreshToken: first.refresh,
            clientId: connection.clientId,
          })

          yield* service.revokeToken(first.refresh)

          return {
            first: yield* stillWorks(connection, first),
            rotated: yield* stillWorks(connection, {
              access: rotated.access_token,
              refresh: rotated.refresh_token,
            }),
          }
        })
      )

      expect(remaining).toEqual({
        first: { access: false, refresh: false },
        rotated: { access: false, refresh: false },
      })
    })

    it('ends the connection in every round where a refresh races the revoke of the same token', async () => {
      const ROUNDS = 40
      const connections = await Promise.all(
        Array.makeBy(ROUNDS, () => newConnection())
      )

      const rounds = await runtime.runPromise(
        Effect.forEach(
          connections,
          (connection) =>
            Effect.gen(function* () {
              const service = yield* OAuthService
              const first = yield* issue(connection, READ, Option.none())
              const [refreshed] = yield* Effect.all(
                [
                  Effect.exit(
                    service.refreshAccessToken({
                      refreshToken: first.refresh,
                      clientId: connection.clientId,
                    })
                  ),
                  service.revokeToken(first.refresh),
                ],
                { concurrency: 'unbounded' }
              )
              const left = yield* stillWorks(connection, first)
              const rotated = yield* Exit.match(refreshed, {
                onFailure: () => Effect.succeed(left),
                onSuccess: (tokens) =>
                  stillWorks(connection, {
                    access: tokens.access_token,
                    refresh: tokens.refresh_token,
                  }),
              })
              return { left, rotated }
            }),
          { concurrency: 8 }
        )
      )

      expect(
        Array.filter(
          rounds,
          ({ left, rotated }) =>
            left.access || left.refresh || rotated.access || rotated.refresh
        )
      ).toEqual([])
    })

    /** A connection whose first refresh token was already rotated into a second pair. */
    const rotatedConnection = (connection: ConnectionKey) =>
      Effect.gen(function* () {
        const service = yield* OAuthService
        const first = yield* issue(connection, READ, Option.none())
        const second = yield* service.refreshAccessToken({
          refreshToken: first.refresh,
          clientId: connection.clientId,
        })
        return {
          first,
          second: {
            access: second.access_token,
            refresh: second.refresh_token,
          },
        }
      })

    it('ends the connection in every round where a refresh of the current token races the revoke of a rotated one', async () => {
      const ROUNDS = 40
      const connections = await Promise.all(
        Array.makeBy(ROUNDS, () => newConnection())
      )

      const rounds = await runtime.runPromise(
        Effect.forEach(
          connections,
          (connection) =>
            Effect.gen(function* () {
              const service = yield* OAuthService
              const { first, second } = yield* rotatedConnection(connection)
              const [refreshed] = yield* Effect.all(
                [
                  Effect.exit(
                    service.refreshAccessToken({
                      refreshToken: second.refresh,
                      clientId: connection.clientId,
                    })
                  ),
                  service.revokeToken(first.refresh),
                ],
                { concurrency: 'unbounded' }
              )
              const left = yield* stillWorks(connection, second)
              const third = yield* Exit.match(refreshed, {
                onFailure: () => Effect.succeed(left),
                onSuccess: (tokens) =>
                  stillWorks(connection, {
                    access: tokens.access_token,
                    refresh: tokens.refresh_token,
                  }),
              })
              return { left, third }
            }),
          { concurrency: 8 }
        )
      )

      expect(
        Array.filter(
          rounds,
          ({ left, third }) =>
            left.access || left.refresh || third.access || third.refresh
        )
      ).toEqual([])
    })

    it('answers every one of two revokes of two refresh tokens of one connection', async () => {
      const ROUNDS = 40
      const connections = await Promise.all(
        Array.makeBy(ROUNDS, () => newConnection())
      )

      const rounds = await runtime.runPromise(
        Effect.forEach(
          connections,
          (connection) =>
            Effect.gen(function* () {
              const service = yield* OAuthService
              const { first, second } = yield* rotatedConnection(connection)
              const revokes = yield* Effect.all(
                [
                  Effect.exit(service.revokeToken(first.refresh)),
                  Effect.exit(service.revokeToken(second.refresh)),
                ],
                { concurrency: 'unbounded' }
              )
              return {
                failed: Array.filter(revokes, Exit.isFailure).length,
                left: yield* stillWorks(connection, second),
              }
            }),
          { concurrency: 8 }
        )
      )

      expect(
        Array.filter(
          rounds,
          ({ failed, left }) => failed > 0 || left.access || left.refresh
        )
      ).toEqual([])
    })

    it('refuses a rotated refresh token and keeps the connection it rotated into', async () => {
      const connection = await newConnection()

      const outcome = await runtime.runPromise(
        Effect.gen(function* () {
          const service = yield* OAuthService
          const first = yield* issue(connection, READ, Option.none())
          const rotated = yield* service.refreshAccessToken({
            refreshToken: first.refresh,
            clientId: connection.clientId,
          })
          const replay = yield* Effect.flip(
            service.refreshAccessToken({
              refreshToken: first.refresh,
              clientId: connection.clientId,
            })
          )
          const access = yield* Effect.exit(
            service.validateBearerToken(rotated.access_token)
          )
          return { replay, access: Exit.isSuccess(access) }
        })
      )

      expect(outcome.replay).toMatchObject({
        _tag: 'OAuthError',
        error: 'invalid_grant',
      })
      expect(outcome.access).toBe(true)
    })

    it('writes the session of an exchange with its tokens, and a refresh grant leaves it', async () => {
      const connection = await newConnection()

      const tokens = await runtime.runPromise(
        Effect.gen(function* () {
          const repo = yield* OAuthRepository
          const exchanged = yield* issue(
            connection,
            READ,
            Option.some({ apiJwt: 'jwt-1', apiRefreshToken: 'refresh-1' })
          )
          const refreshed = yield* issue(connection, READ, Option.none())
          return {
            access: yield* repo.getAccessToken(exchanged.access),
            refresh: yield* repo.getRefreshToken(refreshed.refresh),
          }
        })
      )

      expect(Option.isSome(tokens.access)).toBe(true)
      expect(Option.isSome(tokens.refresh)).toBe(true)
      expect(await sessionOf(connection)).toEqual(
        Option.some({ apiJwt: 'jwt-1', apiRefreshToken: 'refresh-1' })
      )
    })

    it('keeps none of an exchange whose session write fails', async () => {
      const connection = await newConnection()
      await runtime.runPromise(
        issue(
          connection,
          READ,
          Option.some({ apiJwt: 'jwt-0', apiRefreshToken: 'refresh-0' })
        )
      )
      const failing = `${run}-failing`

      const outcome = await runtime.runPromise(
        Effect.gen(function* () {
          const repo = yield* OAuthRepository
          const token = (kind: string) => ({
            ...connection,
            token: `${failing}-${kind}`,
            scopes: READ,
            expiresAt: new Date(Date.now() + HOUR_MS),
          })
          // Postgres refuses a NUL character in text, so the third write fails.
          const exit = yield* Effect.exit(
            repo.saveIssuedTokens({
              accessToken: token('access'),
              refreshToken: token('refresh'),
              apiSession: Option.some({
                apiJwt: 'jwt-\u0000',
                apiRefreshToken: 'refresh-1',
              }),
            })
          )
          return {
            failed: Exit.isFailure(exit),
            access: yield* repo.getAccessToken(`${failing}-access`),
            refresh: yield* repo.getRefreshToken(`${failing}-refresh`),
          }
        })
      )

      expect(outcome.failed).toBe(true)
      expect(Option.isNone(outcome.access)).toBe(true)
      expect(Option.isNone(outcome.refresh)).toBe(true)
      expect(await sessionOf(connection)).toEqual(
        Option.some({ apiJwt: 'jwt-0', apiRefreshToken: 'refresh-0' })
      )
    })

    it('decides on the session a narrowing exchange stored while a renewal was in flight', async () => {
      const connection = await newConnection()
      const expiredJwt = await signApiJwt({
        scopes: READ_WRITE,
        expiresIn: -60,
      })
      const renewedJwt = await signApiJwt({ scopes: READ_WRITE })
      const narrowJwt = await signApiJwt({ scopes: READ })
      refreshCalls = []
      const { access } = await runtime.runPromise(
        issue(
          connection,
          READ_WRITE,
          Option.some({ apiJwt: expiredJwt, apiRefreshToken: 'refresh-wide' })
        )
      )
      const CARE_PLANT = Target.Tool({
        name: 'care_plant',
        scope: 'plants:write',
      })
      const LIST_PLANTS = Target.Tool({
        name: 'list_plants',
        scope: 'plants:read',
      })

      const outcome = await runtime.runPromise(
        Effect.gen(function* () {
          const started = yield* Deferred.make<void>()
          const release = yield* Deferred.make<void>()
          renewWith = (refreshToken) =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as({
                accessToken: renewedJwt,
                refreshToken: `${refreshToken}-next`,
                expiresIn: 900,
              })
            )

          const call = yield* Effect.forkChild(
            admit(`Bearer ${access}`, Effect.succeed([CARE_PLANT]))
          )
          yield* Deferred.await(started)
          yield* issue(
            connection,
            READ,
            Option.some({
              apiJwt: narrowJwt,
              apiRefreshToken: 'refresh-narrow',
            })
          )
          yield* Deferred.succeed(release, undefined)
          const write = yield* Fiber.join(call)
          const read = yield* admit(
            `Bearer ${access}`,
            Effect.succeed([LIST_PLANTS])
          )
          return { write, read }
        })
      )

      expect(outcome.write).toMatchObject({
        _tag: 'Refused',
        challenge: { _tag: 'Challenge403', scope: READ_WRITE },
      })
      expect(outcome.read).toMatchObject({
        _tag: 'Admitted',
        connection: { usable: READ },
      })
      expect(
        outcome.read._tag === 'Admitted'
          ? Option.flatMap(outcome.read.connection.apiJwt, Result.getSuccess)
          : Option.none()
      ).toEqual(Option.some(narrowJwt))
      expect(refreshCalls).toEqual(['refresh-wide'])
      expect(await sessionOf(connection)).toEqual(
        Option.some({ apiJwt: narrowJwt, apiRefreshToken: 'refresh-narrow' })
      )
    })
  }
)
