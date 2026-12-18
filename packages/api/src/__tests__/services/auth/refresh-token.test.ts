import {
  mockRefreshToken,
  mockRevokedRefreshToken,
} from '@lily/api/__tests__/fixtures/refresh-tokens'
import {
  mockSuspendedUser,
  mockUsers,
} from '@lily/api/__tests__/fixtures/users'
import { createMockJWTService } from '@lily/api/__tests__/mocks/jwt.service'
import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import {
  clearRefreshTokenStore,
  createMockRefreshTokenRepository,
  getRefreshTokenStore,
} from '@lily/api/__tests__/mocks/refresh-token.repository'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { refreshToken } from '@lily/api/services/auth/endpoints/refresh-token'
import { failureOf } from '@lily/shared/testing'
import { Array, Cause, Effect, Exit, Layer, Option } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

describe('refreshToken', () => {
  afterEach(() => {
    clearRefreshTokenStore()
  })

  const createTestLayer = (
    options: {
      tokens?: (typeof mockRefreshToken)[]
      users?: typeof mockUsers
      jwtOptions?: Parameters<typeof createMockJWTService>[0]
      rateLimiterOptions?: Parameters<typeof createMockRateLimiterService>[0]
    } = {}
  ) =>
    Layer.mergeAll(
      createMockRefreshTokenRepository({
        tokens: options.tokens ?? [mockRefreshToken],
      }),
      createMockUserRepository(options.users ?? mockUsers),
      createMockJWTService(options.jwtOptions ?? {}),
      createMockRateLimiterService(options.rateLimiterOptions ?? {})
    )

  it('should fail with invalid refresh token', async () => {
    const result = await Effect.runPromiseExit(
      refreshToken({ refreshToken: 'completely-invalid-token' }).pipe(
        Effect.provide(
          createTestLayer({
            tokens: [], // No tokens in store
          })
        )
      )
    )

    expect(failureOf(result)).toMatchObject({
      _tag: 'AuthError',
      message: 'Invalid or expired refresh token',
    })
  })

  it('should keep the original revocation time on grace-window reuse', async () => {
    const revokedAt = new Date(Date.now() - 5 * 1000)
    const justRotatedToken = {
      ...mockRevokedRefreshToken,
      revokedAt,
    }

    await Effect.runPromise(
      refreshToken({ refreshToken: 'just-rotated-token' }).pipe(
        Effect.provide(
          createTestLayer({
            tokens: [justRotatedToken],
            jwtOptions: {
              refreshTokenHash: justRotatedToken.tokenHash,
            },
          })
        )
      )
    )

    const stored = Option.getOrNull(
      Array.findFirst(
        getRefreshTokenStore(),
        (t) => t.id === justRotatedToken.id
      )
    )
    expect(stored?.revokedAt).toEqual(revokedAt)
  })

  it('should propagate RateLimitExceededError when throttled', async () => {
    const result = await Effect.runPromiseExit(
      refreshToken({ refreshToken: 'valid-refresh-token' }).pipe(
        Effect.provide(
          createTestLayer({
            rateLimiterOptions: { shouldExceedLimit: true },
          })
        )
      )
    )

    expect(failureOf(result)._tag).toBe('RateLimitExceededError')
    const failure = Exit.isFailure(result)
      ? Option.getOrNull(Cause.findErrorOption(result.cause))
      : null
    expect(failure).toMatchObject({ _tag: 'RateLimitExceededError' })
  })

  it('should fail when user not found', async () => {
    // Token references a user that doesn't exist
    const tokenForMissingUser = {
      ...mockRefreshToken,
      userId: 'non-existent-user',
    }

    const result = await Effect.runPromiseExit(
      refreshToken({ refreshToken: 'token-for-missing-user' }).pipe(
        Effect.provide(
          createTestLayer({
            tokens: [tokenForMissingUser],
            users: [], // No users
          })
        )
      )
    )

    expect(failureOf(result)).toMatchObject({
      _tag: 'AuthError',
      message: 'User not found',
    })
  })

  it('should fail for suspended user', async () => {
    const tokenForSuspendedUser = {
      ...mockRefreshToken,
      userId: mockSuspendedUser.id,
    }

    const result = await Effect.runPromiseExit(
      refreshToken({ refreshToken: 'token-for-suspended-user' }).pipe(
        Effect.provide(
          createTestLayer({
            tokens: [tokenForSuspendedUser],
            users: [mockSuspendedUser],
          })
        )
      )
    )

    expect(failureOf(result)).toMatchObject({
      _tag: 'AuthError',
      message: 'Account is not active',
    })
  })
})
