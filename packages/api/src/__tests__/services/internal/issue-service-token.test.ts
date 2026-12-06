import {
  type CreateUserData,
  UserRepository,
} from '@lily/api/repositories/user.repository'
import { ACCESS_TOKEN_EXPIRY_SECONDS } from '@lily/api/services/auth/constants'
import { ServiceTokenRequest } from '@lily/api/services/internal/api'
import { issueServiceToken } from '@lily/api/services/internal/endpoints/issue-service-token'
import { JWTServiceLive } from '@lily/api/services/jwt/service'
import * as PgDrizzle from '@lily/db/effect-drizzle'
import { ZoneName } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import {
  ConfigProvider,
  Effect,
  type Exit,
  Layer,
  Option,
  Schema,
} from 'effect'
import * as jose from 'jose'
import { afterEach, describe, expect, it } from 'vitest'
import {
  mockExpiredMagicLink,
  mockMagicLink,
  mockUsedMagicLink,
} from '../../fixtures/magic-links'
import {
  mockSuspendedUser,
  mockUser1,
  mockUser2,
  mockUsers,
} from '../../fixtures/users'
import { createMockJWTService } from '../../mocks/jwt.service'
import {
  clearMagicLinkStore,
  createMockMagicLinkRepository,
} from '../../mocks/magic-link.repository'
import {
  clearRefreshTokenStore,
  createMockRefreshTokenRepository,
  getRefreshTokenStore,
} from '../../mocks/refresh-token.repository'
import { createMockUserRepository } from '../../mocks/user.repository'

/**
 * Creates a PgDrizzle mock that supports chainable
 * update().set().where().returning() calls, returning
 * an empty array so the source code falls back gracefully.
 * Each value set goes to `writes`.
 */
const createChainablePgDrizzle = (
  writes: Array<unknown> = []
): Layer.Layer<PgDrizzle.PgDrizzle> => {
  const returning = () => Effect.succeed([])
  const where = () => ({ returning })
  const set = (values: unknown) => {
    writes.push(values)
    return { where }
  }
  const update = () => ({ set })

  return Layer.succeed(PgDrizzle.PgDrizzle, {
    update,
  } as unknown as PgDrizzle.PgDrizzle['Service'])
}

describe('issueServiceToken', () => {
  afterEach(() => {
    clearMagicLinkStore()
    clearRefreshTokenStore()
  })

  const createTestLayer = (
    options: {
      magicLinks?: (typeof mockMagicLink)[]
      users?: typeof mockUsers
      jwtOptions?: Parameters<typeof createMockJWTService>[0]
    } = {}
  ) =>
    Layer.mergeAll(
      createMockMagicLinkRepository({
        magicLinks: options.magicLinks ?? [mockMagicLink],
      }),
      createMockRefreshTokenRepository({ tokens: [] }),
      createMockUserRepository(options.users ?? mockUsers),
      createMockJWTService(options.jwtOptions ?? {}),
      createChainablePgDrizzle()
    )

  const expectFailureMessage = (
    exit: Exit.Exit<unknown, { message: string }>,
    message: string
  ) => {
    expect(failureOf(exit).message).toBe(message)
  }

  it('should return JWT and refresh token for valid magic link', async () => {
    const magicLink = {
      ...mockMagicLink,
      email: mockUser1.email,
    }

    const result = await Effect.runPromise(
      issueServiceToken({ magicLinkCode: magicLink.token }).pipe(
        Effect.provide(createTestLayer({ magicLinks: [magicLink] }))
      )
    )

    expect(result.accessToken).toBeDefined()
    expect(result.refreshToken).toBeDefined()
    expect(result.user.id).toBe(mockUser1.id)
    expect(result.user.email).toBe(mockUser1.email)
  })

  it('should fail with invalid magic link code', async () => {
    const exit = await Effect.runPromiseExit(
      issueServiceToken({ magicLinkCode: 'nonexistent-code' }).pipe(
        Effect.provide(createTestLayer({ magicLinks: [] }))
      )
    )

    expectFailureMessage(exit, 'Invalid or expired magic link')
  })

  it('should fail when magic link is already used', async () => {
    const exit = await Effect.runPromiseExit(
      issueServiceToken({
        magicLinkCode: mockUsedMagicLink.token,
      }).pipe(
        Effect.provide(createTestLayer({ magicLinks: [mockUsedMagicLink] }))
      )
    )

    expectFailureMessage(exit, 'Invalid or expired magic link')
  })

  it('should fail when magic link is expired', async () => {
    const exit = await Effect.runPromiseExit(
      issueServiceToken({
        magicLinkCode: mockExpiredMagicLink.token,
      }).pipe(
        Effect.provide(createTestLayer({ magicLinks: [mockExpiredMagicLink] }))
      )
    )

    expectFailureMessage(exit, 'Invalid or expired magic link')
  })

  describe('an email without an account', () => {
    const magicLink = { ...mockMagicLink, email: 'nobody@example.com' }

    /** Signs in `request` against existing `users`, recording each account it creates. */
    const signIn = async (
      request: Omit<ServiceTokenRequest, 'magicLinkCode'>,
      users = mockUsers
    ) => {
      const created: Array<CreateUserData> = []
      const recordingUsers = Layer.effect(
        UserRepository,
        Effect.map(UserRepository, (repo) => ({
          ...repo,
          createOrGetByEmail: (data: CreateUserData) => {
            created.push(data)
            return repo.createOrGetByEmail(data)
          },
        }))
      ).pipe(Layer.provide(createMockUserRepository(users)))
      const result = await Effect.runPromise(
        issueServiceToken({ magicLinkCode: magicLink.token, ...request }).pipe(
          Effect.provide(
            Layer.mergeAll(
              createMockMagicLinkRepository({ magicLinks: [magicLink] }),
              createMockRefreshTokenRepository({ tokens: [] }),
              recordingUsers,
              createMockJWTService({}),
              createChainablePgDrizzle()
            )
          )
        )
      )
      return { created, result }
    }

    it('gets a verified account in the zone and language of the browser', async () => {
      const { created, result } = await signIn({
        timezone: 'Europe/Paris',
        language: 'fr',
      })

      expect(created).toEqual([
        {
          email: 'nobody@example.com',
          emailVerified: true,
          timezone: 'Europe/Paris',
          language: 'fr',
        },
      ])
      expect(result.user.email).toBe('nobody@example.com')
      expect(getRefreshTokenStore()).toHaveLength(1)
    })

    it('stores the canonical zone of an alias the browser reports', async () => {
      const { created } = await signIn({ timezone: 'Eire' })

      expect(created).toMatchObject([{ timezone: 'Europe/Dublin' }])
    })

    it('keeps the account defaults when the browser sends no zone or language it can use', async () => {
      const { created } = await signIn({ timezone: 'Not/AZone' })

      expect(created).toEqual([
        { email: 'nobody@example.com', emailVerified: true },
      ])
    })

    it('creates no account for an email that has one, and leaves its zone and language', async () => {
      const users = [
        {
          ...mockUser1,
          email: 'nobody@example.com',
          timezone: ZoneName.make('America/New_York'),
          language: 'en' as const,
        },
      ]

      const { created, result } = await signIn(
        { timezone: 'Asia/Tokyo', language: 'fr' },
        users
      )

      expect(created).toEqual([])
      expect(result.user.id).toBe(mockUser1.id)
      expect(users).toMatchObject([
        { timezone: 'America/New_York', language: 'en' },
      ])
    })
  })

  it('should fail when user is suspended', async () => {
    const magicLink = {
      ...mockMagicLink,
      email: mockSuspendedUser.email,
    }

    const exit = await Effect.runPromiseExit(
      issueServiceToken({ magicLinkCode: magicLink.token }).pipe(
        Effect.provide(
          createTestLayer({
            magicLinks: [magicLink],
            users: [mockSuspendedUser],
          })
        )
      )
    )

    expectFailureMessage(exit, 'Account is suspended')
  })

  describe('the verified flag of an account that exists', () => {
    const signInAs = async (user: (typeof mockUsers)[number]) => {
      const writes: Array<unknown> = []
      const result = await Effect.runPromise(
        issueServiceToken({ magicLinkCode: mockMagicLink.token }).pipe(
          Effect.provide(
            Layer.mergeAll(
              createMockMagicLinkRepository({
                magicLinks: [{ ...mockMagicLink, email: user.email }],
              }),
              createMockRefreshTokenRepository({ tokens: [] }),
              createMockUserRepository([user]),
              createMockJWTService({}),
              createChainablePgDrizzle(writes)
            )
          )
        )
      )
      return { writes, result }
    }

    it('is set when the link signs in an unverified account', async () => {
      const { writes, result } = await signInAs(mockUser2)

      expect(mockUser2.emailVerified).toBe(false)
      expect(writes).toMatchObject([{ emailVerified: true }])
      expect(result.user.id).toBe(mockUser2.id)
    })

    it('is not written again for a verified account', async () => {
      const { writes } = await signInAs(mockUser1)

      expect(mockUser1.emailVerified).toBe(true)
      expect(writes).toEqual([])
    })
  })

  it('should succeed for unverified email user', async () => {
    const magicLink = {
      ...mockMagicLink,
      email: mockUser2.email,
    }

    // mockUser2 has emailVerified: false, which triggers
    // db.update — the PgDrizzle mock is a no-op so the
    // update returns empty array and falls back to existing user
    const result = await Effect.runPromise(
      issueServiceToken({ magicLinkCode: magicLink.token }).pipe(
        Effect.provide(
          createTestLayer({
            magicLinks: [magicLink],
            users: [mockUser2],
          })
        )
      )
    )

    expect(result.accessToken).toBeDefined()
    expect(result.user.email).toBe(mockUser2.email)
  })

  it('should return correct expiresIn value', async () => {
    const magicLink = {
      ...mockMagicLink,
      email: mockUser1.email,
    }

    const result = await Effect.runPromise(
      issueServiceToken({ magicLinkCode: magicLink.token }).pipe(
        Effect.provide(createTestLayer({ magicLinks: [magicLink] }))
      )
    )

    expect(result.expiresIn).toBe(ACCESS_TOKEN_EXPIRY_SECONDS)
  })

  it('should create a refresh token record', async () => {
    const magicLink = {
      ...mockMagicLink,
      email: mockUser1.email,
    }

    await Effect.runPromise(
      issueServiceToken({ magicLinkCode: magicLink.token }).pipe(
        Effect.provide(createTestLayer({ magicLinks: [magicLink] }))
      )
    )

    const store = getRefreshTokenStore()
    expect(store).toHaveLength(1)
    expect(store[0]?.userId).toBe(mockUser1.id)
  })

  describe('the scopes of the connection', () => {
    const magicLink = { ...mockMagicLink, email: mockUser1.email }

    // The real signer, so the test reads the claim the api would verify. The
    // mocks fill their stores when the layer is built, so each test builds it.
    const signingLayer = (users = mockUsers) =>
      Layer.mergeAll(
        createMockMagicLinkRepository({ magicLinks: [magicLink] }),
        createMockRefreshTokenRepository({ tokens: [] }),
        createMockUserRepository(users),
        JWTServiceLive.pipe(
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ JWT_SECRET: 'issue-service-token' })
            )
          )
        ),
        createChainablePgDrizzle()
      )

    const issue = (request: ServiceTokenRequest) =>
      Effect.runPromise(
        issueServiceToken(request).pipe(Effect.provide(signingLayer()))
      )

    it('signs and stores the scopes it is asked for, each once and in a fixed order', async () => {
      const result = await issue({
        magicLinkCode: magicLink.token,
        scopes: ['plants:write', 'plants:read', 'plants:write'],
      })

      expect(jose.decodeJwt(result.accessToken).scope).toBe(
        'plants:read plants:write'
      )
      const [row] = getRefreshTokenStore()
      expect(row?.scopes).toEqual(Option.some(['plants:read', 'plants:write']))
    })

    it('signs an app session when the request names no scope', async () => {
      const result = await issue({ magicLinkCode: magicLink.token })

      expect(jose.decodeJwt(result.accessToken)).not.toHaveProperty('scope')
      const [row] = getRefreshTokenStore()
      expect(row?.scopes).toEqual(Option.none())
    })

    it('signs the session of a new account with the scopes it is asked for', async () => {
      const result = await Effect.runPromise(
        issueServiceToken({
          magicLinkCode: magicLink.token,
          scopes: ['plants:read'],
        }).pipe(Effect.provide(signingLayer([mockUser2])))
      )

      expect(result.user.email).toBe(mockUser1.email)
      expect(jose.decodeJwt(result.accessToken).scope).toBe('plants:read')
      const [row] = getRefreshTokenStore()
      expect(row?.scopes).toEqual(Option.some(['plants:read']))
    })

    it.each([
      [{ magicLinkCode: 'code' }],
      [{ magicLinkCode: 'code', scopes: ['knowledge:read'] }],
      [{ magicLinkCode: 'code', timezone: 'Europe/Paris', language: 'fr' }],
    ])('accepts the request %j', (request) => {
      expect(Schema.decodeUnknownOption(ServiceTokenRequest)(request)).toEqual(
        Option.some(request)
      )
    })

    it.each([
      [{ magicLinkCode: 'code', scopes: [] }],
      [{ magicLinkCode: 'code', scopes: ['plants:admin'] }],
      [{ magicLinkCode: 'code', language: 'de' }],
    ])('refuses the request %j', (request) => {
      expect(Schema.decodeUnknownOption(ServiceTokenRequest)(request)).toEqual(
        Option.none()
      )
    })
  })
})
