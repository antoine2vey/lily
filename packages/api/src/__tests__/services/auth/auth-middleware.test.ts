import type { UserFixture } from '@lily/api/__tests__/fixtures/users'
import {
  mockAdminUser,
  mockSuspendedUser,
  mockUsers,
} from '@lily/api/__tests__/fixtures/users'
import { createMockJWTService } from '@lily/api/__tests__/mocks/jwt.service'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { missingScope } from '@lily/api/services/auth/endpoint-scopes'
import { Grant } from '@lily/api/services/auth/middleware.types'
import { validateUserFromToken } from '@lily/api/services/auth/user-validator'
import { UnauthorizedError } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import { Effect, Exit, Layer, Option, Redacted } from 'effect'
import { describe, expect, it } from 'vitest'

describe('Authentication Middleware (validateUserFromToken)', () => {
  const createTestLayer = (options: {
    jwtOptions?: Parameters<typeof createMockJWTService>[0]
    users?: UserFixture[]
  }) =>
    Layer.mergeAll(
      createMockJWTService(options.jwtOptions),
      createMockUserRepository(options.users ?? mockUsers)
    )

  const createError = (message: string) => new UnauthorizedError({ message })

  it('should successfully authenticate with valid token', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        verifyResult: {
          sub: 'user-1',
          email: 'test@example.com',
          role: 'user',
          status: 'active',
        },
      },
      users: mockUsers,
    })

    const result = await Effect.runPromise(
      validateUserFromToken({
        token: Redacted.make('valid-token'),
        createError,
      }).pipe(Effect.provide(layer))
    )

    expect(result.profile.id).toBe('user-1')
    expect(result.profile.email).toBe('test@example.com')
    expect(result.user).toBeDefined()
  })

  it('should fail with Unauthorized for invalid token', async () => {
    const layer = createTestLayer({
      jwtOptions: { shouldFailVerify: true },
      users: mockUsers,
    })

    const result = await Effect.runPromiseExit(
      validateUserFromToken({
        token: Redacted.make('invalid-token'),
        createError,
      }).pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toMatchObject({
      _tag: 'JWTError',
      code: 'INVALID_TOKEN',
    })
  })

  it('should fail with Unauthorized when user not found', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        verifyResult: {
          sub: 'non-existent-user',
          email: 'test@example.com',
          role: 'user',
          status: 'active',
        },
      },
      users: mockUsers,
    })

    const result = await Effect.runPromiseExit(
      validateUserFromToken({
        token: Redacted.make('valid-token'),
        createError,
      }).pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toEqual(createError('Authentication failed'))
    if (Exit.isFailure(result)) {
      const error = result.cause
      expect(error).toBeDefined()
    }
  })

  it('should fail when user status is not active', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        verifyResult: {
          sub: 'user-1',
          email: 'test@example.com',
          role: 'user',
          status: 'suspended',
        },
      },
      users: mockUsers,
    })

    const result = await Effect.runPromiseExit(
      validateUserFromToken({
        token: Redacted.make('valid-token'),
        createError,
      }).pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toEqual(createError('Account is not active'))
  })

  it('should fail for expired token', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        shouldFailVerify: true,
        verifyErrorCode: 'EXPIRED_TOKEN',
      },
      users: mockUsers,
    })

    const result = await Effect.runPromiseExit(
      validateUserFromToken({
        token: Redacted.make('expired-token'),
        createError,
      }).pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toMatchObject({
      _tag: 'JWTError',
      code: 'EXPIRED_TOKEN',
    })
  })

  it('should require admin role when requireAdmin is true', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        verifyResult: {
          sub: 'user-1',
          email: 'test@example.com',
          role: 'user',
          status: 'active',
        },
      },
      users: mockUsers,
    })

    const result = await Effect.runPromiseExit(
      validateUserFromToken({
        token: Redacted.make('valid-token'),
        createError,
        requireAdmin: true,
      }).pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toEqual(createError('Insufficient permissions'))
  })

  it('should allow admin when requireAdmin is true and user is admin', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        verifyResult: {
          sub: 'admin-1',
          email: 'admin@example.com',
          role: 'admin',
          status: 'active',
        },
      },
      users: [mockAdminUser],
    })

    const result = await Effect.runPromise(
      validateUserFromToken({
        token: Redacted.make('valid-token'),
        createError,
        requireAdmin: true,
      }).pipe(Effect.provide(layer))
    )

    expect(result.profile.id).toBe('admin-1')
    expect(result.profile.role).toBe('admin')
  })

  it('should build correct user profile from database user', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        verifyResult: {
          sub: 'user-1',
          email: 'test@example.com',
          role: 'user',
          status: 'active',
        },
      },
      users: mockUsers,
    })

    const result = await Effect.runPromise(
      validateUserFromToken({
        token: Redacted.make('valid-token'),
        createError,
      }).pipe(Effect.provide(layer))
    )

    expect(result.profile).toMatchObject({
      id: expect.any(String),
      email: expect.any(String),
      role: expect.any(String),
      status: expect.any(String),
    })
  })

  it('should fail when database user status differs from JWT', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        verifyResult: {
          sub: 'user-suspended',
          email: 'suspended@example.com',
          role: 'user',
          status: 'active', // JWT says active
        },
      },
      users: [mockSuspendedUser], // But DB says suspended
    })

    const result = await Effect.runPromiseExit(
      validateUserFromToken({
        token: Redacted.make('valid-token'),
        createError,
      }).pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toEqual(createError('Account is not active'))
  })

  it('reads a token without a scope claim as the app', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        verifyResult: {
          sub: 'user-1',
          email: 'test@example.com',
          role: 'user',
          status: 'active',
        },
      },
    })

    const result = await Effect.runPromise(
      validateUserFromToken({
        token: Redacted.make('valid-token'),
        createError,
      }).pipe(Effect.provide(layer))
    )

    expect(result.grant).toEqual(Grant.App())
  })

  it('reads a scope claim as a connection held to those scopes', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        verifyResult: {
          sub: 'user-1',
          email: 'test@example.com',
          role: 'user',
          status: 'active',
          scope: ['plants:read', 'account:read'],
        },
      },
    })

    const result = await Effect.runPromise(
      validateUserFromToken({
        token: Redacted.make('valid-token'),
        createError,
      }).pipe(Effect.provide(layer))
    )

    expect(result.grant).toEqual(
      Grant.Connection({ scopes: new Set(['plants:read', 'account:read']) })
    )
  })

  it('refuses a scoped token of an admin when requireAdmin is true', async () => {
    const layer = createTestLayer({
      jwtOptions: {
        verifyResult: {
          sub: 'admin-1',
          email: 'admin@example.com',
          role: 'admin',
          status: 'active',
          scope: ['plants:read'],
        },
      },
      users: [mockAdminUser],
    })

    const result = await Effect.runPromiseExit(
      validateUserFromToken({
        token: Redacted.make('valid-token'),
        createError,
        requireAdmin: true,
      }).pipe(Effect.provide(layer))
    )

    expect(failureOf(result)).toEqual(createError('Insufficient permissions'))
  })
})

describe('missingScope', () => {
  const reader = Grant.Connection({ scopes: new Set(['plants:read']) })

  it('finds nothing missing for the app, even on an app-only row', () => {
    expect(missingScope(Grant.App(), 'users', 'deleteAccount')).toEqual(
      Option.none()
    )
  })

  it('finds nothing missing when the connection holds the row scope', () => {
    expect(missingScope(reader, 'plants', 'getPlants')).toEqual(Option.none())
  })

  it('names the scope of the row when the connection lacks it', () => {
    expect(missingScope(reader, 'plants', 'createPlant')).toEqual(
      Option.some('plants:write')
    )
  })

  it('refuses an app-only row whatever the connection holds', () => {
    expect(missingScope(reader, 'aiChat', 'listConversations')).toEqual(
      Option.some('app-only')
    )
  })

  it('keys a row by its group, so the same endpoint name elsewhere is refused', () => {
    expect(missingScope(reader, 'internal', 'getPlants')).toEqual(
      Option.some('app-only')
    )
  })
})
