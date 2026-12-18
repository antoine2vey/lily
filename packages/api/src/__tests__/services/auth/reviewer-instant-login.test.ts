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
import { Duration, Effect, Layer, Logger, Ref } from 'effect'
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
const LONG_ONE =
  'reviewer-long-shared-prefix-for-the-alert-key-xx-one@example.test'
const LONG_TWO =
  'reviewer-long-shared-prefix-for-the-alert-key-xx-two@example.test'

const makeHarness = ({ disableVerification = false } = {}) =>
  Effect.gen(function* () {
    const sent = yield* Ref.make<ReadonlyArray<AlertEvent>>([])
    const warnings: Array<unknown> = []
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
        disableVerification,
        reviewerEmails: [FIRST, SECOND, LONG_ONE, LONG_TWO],
      }),
      Logger.layer([
        Logger.make(({ logLevel, message }) => {
          if (logLevel === 'Warn') warnings.push(message)
        }),
      ])
    )
    return {
      sent,
      warnings,
      fromApp: (email: string) =>
        sendMagicLink({ email }, {}).pipe(Effect.provide(layer)),
      fromMcp: (email: string) =>
        sendInternalMagicLink({
          email,
          callbackUrl: 'https://mcp.example/verify?pending=p1',
        }).pipe(Effect.provide(layer)),
    }
  })

describe('the alert of a reviewer instant login', () => {
  afterEach(() => {
    clearMagicLinkStore()
  })

  it('reaches the channel once per address and sign-in path within the warning window', () =>
    Effect.gen(function* () {
      const { sent, fromApp, fromMcp } = yield* makeHarness()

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

  it('reaches the channel for each of two long addresses that share a prefix', () =>
    Effect.gen(function* () {
      const { sent, fromMcp } = yield* makeHarness()

      yield* fromMcp(LONG_ONE)
      yield* fromMcp(LONG_TWO)
      yield* TestClock.adjust(Duration.millis(10))

      expect(yield* Ref.get(sent)).toEqual([
        {
          _tag: 'OperationalWarning',
          source: 'auth',
          summary: `Reviewer instant login used (mcp): ${LONG_ONE}`,
          context: { email: LONG_ONE, via: 'mcp' },
        },
        {
          _tag: 'OperationalWarning',
          source: 'auth',
          summary: `Reviewer instant login used (mcp): ${LONG_TWO}`,
          context: { email: LONG_TWO, via: 'mcp' },
        },
      ])
    }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise))

  it('logs every use, also the ones the channel groups', () =>
    Effect.gen(function* () {
      const { sent, warnings, fromMcp } = yield* makeHarness()

      yield* fromMcp(FIRST)
      yield* fromMcp(FIRST)
      yield* fromMcp(FIRST)
      yield* TestClock.adjust(Duration.millis(10))

      const line = [
        `[auth] Reviewer instant login used (mcp): ${FIRST}`,
        { email: FIRST, via: 'mcp' },
      ]
      expect(yield* Ref.get(sent)).toHaveLength(1)
      expect(warnings).toEqual([line, line, line])
    }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise))

  it('alerts on the app path while DISABLE_MAGIC_LINK_VERIFICATION is on', () =>
    Effect.gen(function* () {
      const { sent, fromApp } = yield* makeHarness({
        disableVerification: true,
      })

      yield* fromApp(FIRST)
      yield* TestClock.adjust(Duration.millis(10))

      expect(yield* Ref.get(sent)).toEqual([
        {
          _tag: 'OperationalWarning',
          source: 'auth',
          summary: `Reviewer instant login used (app): ${FIRST}`,
          context: { email: FIRST, via: 'app' },
        },
      ])
    }).pipe(Effect.provide(TestClock.layer()), Effect.runPromise))
})
