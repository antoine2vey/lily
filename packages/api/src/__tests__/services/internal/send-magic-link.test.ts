import {
  createMockAlerter,
  MockAlerterLive,
} from '@lily/api/__tests__/mocks/alerter'
import {
  MagicLinkConfig,
  sendMagicLink,
} from '@lily/api/services/auth/endpoints/send-magic-link'
import { InternalMagicLinkRequest } from '@lily/api/services/internal/api'
import { sendInternalMagicLink } from '@lily/api/services/internal/endpoints/send-magic-link'
import { failureOf } from '@lily/shared/testing'
import { Array, Effect, Exit, Layer, Schema } from 'effect'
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
    options: {
      users?: typeof mockUsers
      shouldExceedRateLimit?: boolean
      reviewerEmails?: ReadonlyArray<string>
      disableVerification?: boolean
      alerter?: typeof MockAlerterLive
    } = {}
  ) =>
    Layer.mergeAll(
      createMockMagicLinkRepository({ magicLinks: [] }),
      createMockUserRepository(options.users ?? mockUsers),
      createMockRateLimiterService(
        options.shouldExceedRateLimit !== undefined
          ? { shouldExceedLimit: options.shouldExceedRateLimit }
          : {}
      ),
      createMockEmailService(),
      options.alerter ?? MockAlerterLive,
      Layer.succeed(MagicLinkConfig, {
        disableVerification: options.disableVerification ?? false,
        reviewerEmails: options.reviewerEmails ?? [],
      })
    )

  /** Sends `count` links, each to its own email, and answers each outcome. */
  const sendFrom = (clientIp: string | undefined, count: number) =>
    Effect.forEach(Array.range(1, count), (n) =>
      sendInternalMagicLink({
        email: `person-${n}@example.com`,
        callbackUrl: 'https://example.com/callback',
        ...(clientIp === undefined ? {} : { clientIp }),
      }).pipe(
        Effect.match({
          onSuccess: (r) => r.message,
          onFailure: (e) => e._tag,
        })
      )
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
    const outcomes = await Effect.runPromise(
      sendFrom('203.0.113.7', 31).pipe(Effect.provide(createTestLayer()))
    )

    expect(Array.dedupe(Array.take(outcomes, 30))).toEqual(['Magic link sent'])
    expect(outcomes[30]).toBe('RateLimitExceededError')
    expect(getMagicLinkStore()).toHaveLength(30)
  })

  it("shares each address's quota with the app's sign-in", async () => {
    const appSignIn = (ip: string) =>
      sendMagicLink(
        { email: 'app-user@example.com' },
        { 'x-real-ip': ip }
      ).pipe(
        Effect.match({
          onSuccess: () => 'sent',
          onFailure: (e) => e._tag,
        })
      )

    const [, fromSameAddress, fromOtherAddress] = await Effect.runPromise(
      Effect.all([
        sendFrom('203.0.113.7', 30),
        appSignIn('203.0.113.7'),
        appSignIn('198.51.100.23'),
      ]).pipe(Effect.provide(createTestLayer()))
    )

    expect(fromSameAddress).toBe('RateLimitExceededError')
    expect(fromOtherAddress).toBe('sent')
  })

  it("turns an address over its limit away before it spends the email's quota", async () => {
    const send = (clientIp: string) =>
      sendInternalMagicLink({
        email: 'kept@example.com',
        callbackUrl: 'https://example.com/callback',
        clientIp,
      }).pipe(
        Effect.match({
          onSuccess: (r) => r.message,
          onFailure: (e) => e._tag,
        })
      )

    const [, fromFullAddress, fromOtherAddress] = await Effect.runPromise(
      Effect.all([
        sendFrom('203.0.113.7', 30),
        Effect.forEach(Array.range(1, 3), () => send('203.0.113.7')),
        send('198.51.100.23'),
      ]).pipe(Effect.provide(createTestLayer()))
    )

    expect(Array.dedupe(fromFullAddress)).toEqual(['RateLimitExceededError'])
    expect(fromOtherAddress).toBe('Magic link sent')
  })

  it('counts a link without an address only against its email', async () => {
    const outcomes = await Effect.runPromise(
      sendFrom(undefined, 40).pipe(Effect.provide(createTestLayer()))
    )

    expect(Array.dedupe(outcomes)).toEqual(['Magic link sent'])
  })

  it('sends the link to the email as the account stores it', async () => {
    await Effect.runPromise(
      sendInternalMagicLink({
        email: '  Person@Example.COM ',
        callbackUrl: 'https://example.com/callback',
      }).pipe(Effect.provide(createTestLayer()))
    )

    expect(getSentEmails()).toMatchObject([{ to: 'person@example.com' }])
    expect(getMagicLinkStore()).toMatchObject([{ email: 'person@example.com' }])
  })

  describe('the address the request names', () => {
    const decode = (clientIp: string) =>
      Schema.decodeExit(InternalMagicLinkRequest)({
        email: 'a@example.com',
        callbackUrl: 'https://example.com/callback',
        clientIp,
      })

    it.each([
      ['IPv4', '203.0.113.7'],
      ['IPv6', '2001:db8::7'],
      [
        'IPv6 address of 45 characters',
        '0000:0000:0000:0000:0000:ffff:255.255.255.255',
      ],
    ])('takes an %s address', (_, clientIp) => {
      expect(Exit.isSuccess(decode(clientIp))).toBe(true)
    })

    it.each([
      ['the fallback word', 'unknown'],
      ['an empty string', ''],
      ['a host name', 'example.com'],
      ['an address with a port', '203.0.113.7:443'],
      [
        'an IPv6 address with a zone, past 45 characters',
        'fe80:0000:0000:0000:0000:0000:0000:0001%abcdefghijklm',
      ],
      ['a 5,000-character string', 'a'.repeat(5000)],
    ])('refuses %s', (_, clientIp) => {
      expect(failureOf(decode(clientIp))._tag).toBe('SchemaError')
    })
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
  describe('a reviewer address', () => {
    const REVIEWER = 'reviewer@example.test'

    const send = (email: string, clientIp?: string) =>
      sendInternalMagicLink({
        email,
        callbackUrl: 'https://example.com/callback?pending=p1',
        ...(clientIp === undefined ? {} : { clientIp }),
      })

    it('gets its code back instead of an email, and raises an alert', async () => {
      const alerter = createMockAlerter()

      const result = await Effect.runPromise(
        send(REVIEWER).pipe(
          Effect.provide(
            createTestLayer({
              reviewerEmails: [REVIEWER],
              alerter: alerter.layer,
            })
          )
        )
      )

      const [link] = getMagicLinkStore()
      expect(result).toEqual({
        message: 'Magic link sent',
        instantCode: link?.token,
      })
      expect(getSentEmails()).toEqual([])
      expect(alerter.events).toEqual([
        {
          _tag: 'warning',
          source: 'auth',
          summary: `Reviewer instant login used (mcp): ${REVIEWER}`,
          context: { email: REVIEWER, via: 'mcp' },
        },
      ])
    })

    it('matches the list as the app does, whatever the case and spaces', async () => {
      const result = await Effect.runPromise(
        send('  Reviewer@Example.TEST ').pipe(
          Effect.provide(createTestLayer({ reviewerEmails: [REVIEWER] }))
        )
      )

      expect(result.instantCode).toBe(getMagicLinkStore()[0]?.token)
      expect(getMagicLinkStore()).toMatchObject([{ email: REVIEWER }])
    })

    it.each([
      ['an address off the list', 'someone@example.com', [REVIEWER], false],
      [
        'an address that contains the listed one',
        `x${REVIEWER}`,
        [REVIEWER],
        false,
      ],
      [
        'another address on the domain of the listed one',
        'someone@example.test',
        [REVIEWER],
        false,
      ],
      ['the reviewer address when the list is empty', REVIEWER, [], false],
      [
        'an address off the list while DISABLE_MAGIC_LINK_VERIFICATION is on',
        'someone@example.com',
        [REVIEWER],
        true,
      ],
    ])(
      'gets the same answer and email as before for %s',
      async (_, email, reviewerEmails, disableVerification) => {
        const alerter = createMockAlerter()

        const result = await Effect.runPromise(
          send(email).pipe(
            Effect.provide(
              createTestLayer({
                reviewerEmails,
                disableVerification,
                alerter: alerter.layer,
              })
            )
          )
        )

        const [link] = getMagicLinkStore()
        expect(result).toStrictEqual({ message: 'Magic link sent' })
        expect(getSentEmails()).toMatchObject([
          {
            to: email,
            html: expect.stringContaining(
              `https://example.com/callback?pending=p1&code=${link?.token}`
            ),
          },
        ])
        expect(alerter.events).toEqual([])
      }
    )

    it('spends the limits of its email before it gets a code', async () => {
      const alerter = createMockAlerter()

      const outcomes = await Effect.runPromise(
        Effect.forEach(Array.range(1, 5), () =>
          send(REVIEWER).pipe(
            Effect.match({
              onSuccess: (r) =>
                r.instantCode === undefined ? 'email' : 'code',
              onFailure: (e) => e._tag,
            })
          )
        ).pipe(
          Effect.provide(
            createTestLayer({
              reviewerEmails: [REVIEWER],
              alerter: alerter.layer,
            })
          )
        )
      )

      expect(outcomes).toEqual([
        'code',
        'code',
        'code',
        'RateLimitExceededError',
        'RateLimitExceededError',
      ])
      expect(getMagicLinkStore()).toHaveLength(3)
      expect(alerter.events).toHaveLength(3)
    })

    it("spends the browser address's quota before it gets a code", async () => {
      const outcome = await Effect.runPromise(
        Effect.all([
          sendFrom('203.0.113.7', 30),
          send(REVIEWER, '203.0.113.7').pipe(
            Effect.match({
              onSuccess: (r) => r.instantCode,
              onFailure: (e) => e._tag,
            })
          ),
        ]).pipe(
          Effect.map(([, reviewer]) => reviewer),
          Effect.provide(createTestLayer({ reviewerEmails: [REVIEWER] }))
        )
      )

      expect(outcome).toBe('RateLimitExceededError')
    })

    it('gets no code for an address that is not valid, even on the list', async () => {
      const exit = await Effect.runPromiseExit(
        send('not-an-email').pipe(
          Effect.provide(createTestLayer({ reviewerEmails: ['not-an-email'] }))
        )
      )

      expect(failureOf(exit)).toMatchObject({
        _tag: 'AuthError',
        message: 'Invalid email format',
      })
    })
  })
})
