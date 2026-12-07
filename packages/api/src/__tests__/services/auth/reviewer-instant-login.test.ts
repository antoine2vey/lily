import { Alerter } from '@lily/api/services/alerting'
import {
  type AlertEvent,
  makeAlerter,
} from '@lily/api/services/alerting/service'
import {
  MagicLinkConfig,
  sendMagicLink,
} from '@lily/api/services/auth/endpoints/send-magic-link'
import { sendInternalMagicLink } from '@lily/api/services/internal/endpoints/send-magic-link'
import { Duration, Effect, Layer, Ref } from 'effect'
import { TestClock } from 'effect/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { createMockEmailService } from '../../mocks/email.service'
import {
  clearMagicLinkStore,
  createMockMagicLinkRepository,
} from '../../mocks/magic-link.repository'
import { createMockRateLimiterService } from '../../mocks/rate-limiter.service'

const FIRST = 'review-a@example.test'
const SECOND = 'review-b@example.test'

describe('the alert of a reviewer instant login', () => {
  afterEach(() => {
    clearMagicLinkStore()
  })

  it('reaches the channel once per address and sign-in path within the warning window', () =>
    Effect.gen(function* () {
      const sent = yield* Ref.make<ReadonlyArray<AlertEvent>>([])
      const alerter = yield* makeAlerter(
        (event) => Ref.update(sent, (events) => [...events, event]),
        {
          environment: 'test',
          dedupeWindow: Duration.minutes(5),
          warningDedupeWindow: Duration.minutes(15),
        }
      )
      const layer = Layer.mergeAll(
        createMockMagicLinkRepository({ magicLinks: [] }),
        createMockRateLimiterService(),
        createMockEmailService(),
        Layer.succeed(Alerter, alerter),
        Layer.succeed(MagicLinkConfig, {
          disableVerification: false,
          reviewerEmails: [FIRST, SECOND],
        })
      )
      const fromApp = (email: string) =>
        sendMagicLink({ email }, {}).pipe(Effect.provide(layer))
      const fromMcp = (email: string) =>
        sendInternalMagicLink({
          email,
          callbackUrl: 'https://mcp.example/verify?pending=p1',
        }).pipe(Effect.provide(layer))

      yield* fromApp(FIRST)
      yield* TestClock.adjust(Duration.minutes(1))
      yield* fromMcp(SECOND)
      yield* fromMcp(FIRST)
      yield* TestClock.adjust(Duration.minutes(10))
      yield* fromMcp(FIRST)
      yield* TestClock.adjust(Duration.millis(10))

      expect(yield* Ref.get(sent)).toEqual([
        {
          _tag: 'OperationalWarning',
          source: 'auth',
          summary: `Reviewer instant login used (app): ${FIRST}`,
          context: { email: FIRST, via: 'app' },
        },
        {
          _tag: 'OperationalWarning',
          source: 'auth',
          summary: `Reviewer instant login used (mcp): ${SECOND}`,
          context: { email: SECOND, via: 'mcp' },
        },
        {
          _tag: 'OperationalWarning',
          source: 'auth',
          summary: `Reviewer instant login used (mcp): ${FIRST}`,
          context: { email: FIRST, via: 'mcp' },
        },
      ])
    }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise))
})
