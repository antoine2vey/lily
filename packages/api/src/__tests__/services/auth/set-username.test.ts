import {
  mockUser1,
  mockUser2,
  mockUsers,
} from '@lily/api/__tests__/fixtures/users'
import { mockUserProfile } from '@lily/api/__tests__/mocks/auth'
import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { setUsername } from '@lily/api/services/auth/endpoints/set-username'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import type { AuthError } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import { Effect, Exit, Layer, Option, Predicate, pipe } from 'effect'
import { describe, expect, it } from 'vitest'

describe('setUsername', () => {
  const createTestLayer = (
    options: {
      currentUser?: typeof mockUserProfile
      users?: typeof mockUsers
    } = {}
  ) => {
    const currentUser = options.currentUser ?? mockUserProfile
    const users = options.users ?? mockUsers

    return Layer.mergeAll(
      createMockRateLimiterService(),
      createMockUserRepository(users),
      Layer.succeed(CurrentUser, currentUser)
    )
  }

  it('should fail when username too short', async () => {
    const result = await Effect.runPromiseExit(
      setUsername({ username: 'ab' }).pipe(Effect.provide(createTestLayer()))
    )

    expect(failureOf(result)).toMatchObject({
      _tag: 'AuthError',
      message: 'Username must be 3 to 30 letters, numbers, or underscores',
    })
  })

  it('should fail when username too long', async () => {
    const longUsername = 'a'.repeat(31)
    const result = await Effect.runPromiseExit(
      setUsername({ username: longUsername }).pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(failureOf(result)).toMatchObject({
      _tag: 'AuthError',
      message: 'Username must be 3 to 30 letters, numbers, or underscores',
    })
  })

  it('should fail with invalid characters', async () => {
    const result = await Effect.runPromiseExit(
      setUsername({ username: 'invalid@name!' }).pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(failureOf(result)).toMatchObject({
      _tag: 'AuthError',
      message: 'Username must be 3 to 30 letters, numbers, or underscores',
    })
  })

  it('should fail when username already taken', async () => {
    const result = await Effect.runPromiseExit(
      setUsername({ username: 'takenname' }).pipe(
        Effect.provide(
          createTestLayer({
            users: [mockUser1, { ...mockUser2, name: 'takenname' }],
          })
        )
      )
    )

    expect(failureOf(result)).toMatchObject({
      _tag: 'AuthError',
      message: 'Username is already taken',
    })
  })

  it('should allow same username for same user', async () => {
    const currentUser = {
      ...mockUserProfile,
      name: 'existingname',
    }
    const users = [{ ...mockUser1, id: currentUser.id, name: 'existingname' }]

    const result = await Effect.runPromise(
      setUsername({ username: 'existingname' }).pipe(
        Effect.provide(createTestLayer({ currentUser, users }))
      )
    )

    expect(result.name).toBe('existingname')
  })

  it('should accept username with underscores', async () => {
    const result = await Effect.runPromise(
      setUsername({ username: 'valid_user_name' }).pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(result.name).toBe('valid_user_name')
  })

  it('should accept username with numbers', async () => {
    const result = await Effect.runPromise(
      setUsername({ username: 'user123' }).pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(result.name).toBe('user123')
  })

  it('should trim whitespace from username', async () => {
    const result = await Effect.runPromise(
      setUsername({ username: '  validname  ' }).pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(result.name).toBe('validname')
  })

  it('should accept exactly 3 character username', async () => {
    const result = await Effect.runPromise(
      setUsername({ username: 'abc' }).pipe(Effect.provide(createTestLayer()))
    )

    expect(result.name).toBe('abc')
  })

  it('should accept exactly 30 character username', async () => {
    const maxUsername = 'a'.repeat(30)
    const result = await Effect.runPromise(
      setUsername({ username: maxUsername }).pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(result.name).toBe(maxUsername)
  })

  describe('handle rules', () => {
    const currentUser = { ...mockUserProfile, name: 'my_handle' }
    const users = [
      { ...mockUser1, id: currentUser.id, name: 'my_handle' },
      { ...mockUser2, name: 'lilytester1' },
    ]

    const attempt = (
      username: string,
      layer = createTestLayer({ currentUser, users })
    ) =>
      Effect.runPromiseExit(
        setUsername({ username }).pipe(Effect.provide(layer))
      )

    const messageOf = (exit: Exit.Exit<unknown, unknown>) =>
      pipe(
        failureOf(exit),
        Option.fromNullishOr,
        Option.flatMap(Option.liftPredicate(Predicate.isTagged('AuthError'))),
        Option.map((error) => (error as AuthError).message),
        Option.getOrUndefined
      )

    it.each(['admin', 'Admin', 'SUPPORT', 'lily'])(
      'refuses the reserved handle %s',
      async (username) => {
        expect(messageOf(await attempt(username))).toBe(
          'This username is reserved'
        )
      }
    )

    it('lets you change only the case of your own handle', async () => {
      expect(Exit.isSuccess(await attempt('My_Handle'))).toBe(true)
    })

    it('limits a user to five renames a day', async () => {
      const layer = createTestLayer({ currentUser, users })
      const outcomes = []
      for (const name of [
        'one_a',
        'two_b',
        'three_c',
        'four_d',
        'five_e',
        'six_f',
      ]) {
        const exit = await attempt(name, layer)
        outcomes.push(
          Exit.isSuccess(exit)
            ? 'ok'
            : (failureOf(exit) as { _tag: string })._tag
        )
      }

      expect(outcomes).toEqual([
        'ok',
        'ok',
        'ok',
        'ok',
        'ok',
        'RateLimitExceededError',
      ])
    })
  })
})
