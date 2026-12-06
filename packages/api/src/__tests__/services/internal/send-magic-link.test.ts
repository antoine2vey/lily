import { sendInternalMagicLink } from '@lily/api/services/internal/endpoints/send-magic-link'
import { failureOf } from '@lily/shared/testing'
import { Array, Effect, Layer } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'
import { mockUser1, mockUsers } from '../../fixtures/users'
import {
  createMockEmailService,
  getSentEmails,
} from '../../mocks/email.service'
import {
  clearMagicLinkStore,
  createMockMagicLinkRepository,
  getMagicLinkStore,
} from '../../mocks/magic-link.repository'
import { createMockRateLimiterService } from '../../mocks/rate-limiter.service'
import { createMockUserRepository } from '../../mocks/user.repository'

describe('sendInternalMagicLink', () => {
  afterEach(() => {
    clearMagicLinkStore()
  })

  const createTestLayer = (
    options: { users?: typeof mockUsers; shouldExceedRateLimit?: boolean } = {}
  ) =>
    Layer.mergeAll(
      createMockMagicLinkRepository({ magicLinks: [] }),
      createMockUserRepository(options.users ?? mockUsers),
      createMockRateLimiterService(
        options.shouldExceedRateLimit !== undefined
          ? { shouldExceedLimit: options.shouldExceedRateLimit }
          : {}
      ),
      createMockEmailService()
    )

  it('should return success for existing user', async () => {
    const result = await Effect.runPromise(
      sendInternalMagicLink({
        email: mockUser1.email,
        callbackUrl: 'https://example.com/callback',
      }).pipe(Effect.provide(createTestLayer()))
    )

    expect(result.message).toBe('Magic link sent')
  })

  it('sends an email without an account a link that signs it up', async () => {
    const result = await Effect.runPromise(
      sendInternalMagicLink({
        email: 'unknown@example.com',
        callbackUrl: 'https://example.com/callback?pending=p1',
      }).pipe(Effect.provide(createTestLayer()))
    )

    expect(result.message).toBe('Magic link sent')
    const [link] = getMagicLinkStore()
    expect(link?.email).toBe('unknown@example.com')
    expect(getSentEmails()).toMatchObject([
      {
        to: 'unknown@example.com',
        html: expect.stringContaining(
          `https://example.com/callback?pending=p1&code=${link?.token}`
        ),
      },
    ])
  })

  it('answers known and unknown emails alike and sends each the same email', async () => {
    const layer = createTestLayer()
    const send = (email: string) =>
      Effect.runPromise(
        sendInternalMagicLink({
          email,
          callbackUrl: 'https://example.com/callback',
          language: 'fr',
        }).pipe(Effect.provide(layer))
      )

    const known = await send(mockUser1.email)
    const unknown = await send('unknown@example.com')

    expect(unknown).toEqual(known)
    const [toKnown, toUnknown] = getSentEmails()
    expect(toUnknown?.subject).toBe(toKnown?.subject)
    expect(toUnknown?.subject).toBe('Connexion à Lily')
    expect(getMagicLinkStore()).toHaveLength(2)
  })

  it('should fail with invalid email format', async () => {
    const exit = await Effect.runPromiseExit(
      sendInternalMagicLink({
        email: 'not-an-email',
        callbackUrl: 'https://example.com/callback',
      }).pipe(Effect.provide(createTestLayer()))
    )

    expect(failureOf(exit)).toMatchObject({
      _tag: 'AuthError',
      message: 'Invalid email format',
    })
  })

  it('should fail when rate limited', async () => {
    const exit = await Effect.runPromiseExit(
      sendInternalMagicLink({
        email: mockUser1.email,
        callbackUrl: 'https://example.com/callback',
      }).pipe(Effect.provide(createTestLayer({ shouldExceedRateLimit: true })))
    )

    expect(failureOf(exit)._tag).toBe('RateLimitExceededError')
  })

  it('counts the link against the address of the browser that asked for it', async () => {
    const layer = createTestLayer()
    const outcomes = await Effect.runPromise(
      Effect.forEach(Array.range(1, 31), (n) =>
        sendInternalMagicLink({
          email: `person-${n}@example.com`,
          callbackUrl: 'https://example.com/callback',
          clientIp: '203.0.113.7',
        }).pipe(
          Effect.match({
            onSuccess: (r) => r.message,
            onFailure: (e) => e._tag,
          })
        )
      ).pipe(Effect.provide(layer))
    )

    expect(Array.dedupe(Array.take(outcomes, 30))).toEqual(['Magic link sent'])
    expect(outcomes[30]).toBe('RateLimitExceededError')
    expect(getMagicLinkStore()).toHaveLength(30)
  })

  it('should create magic link token for existing user', async () => {
    await Effect.runPromise(
      sendInternalMagicLink({
        email: mockUser1.email,
        callbackUrl: 'https://example.com/callback',
      }).pipe(Effect.provide(createTestLayer()))
    )

    const store = getMagicLinkStore()
    expect(store).toHaveLength(1)
    expect(store[0]?.email).toBe(mockUser1.email)
  })

  it('answers known and unknown emails with the same outcomes under the rate limit', async () => {
    const outcomesFor = (email: string) =>
      Effect.runPromise(
        Effect.forEach(Array.range(1, 4), () =>
          sendInternalMagicLink({
            email,
            callbackUrl: 'https://example.com/callback',
          }).pipe(
            Effect.match({
              onSuccess: (r) => r.message,
              onFailure: (e) => e._tag,
            })
          )
        ).pipe(Effect.provide(createTestLayer()))
      )

    const known = await outcomesFor(mockUser1.email)
    const unknown = await outcomesFor('unknown@example.com')

    expect(known).toEqual([
      'Magic link sent',
      'Magic link sent',
      'Magic link sent',
      'RateLimitExceededError',
    ])
    expect(unknown).toEqual(known)
  })
})
