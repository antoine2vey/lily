import type { MagicLinkRepository } from '@lily/api/repositories/magic-link.repository'
import { Alerter, logAndAlertWarning } from '@lily/api/services/alerting'
import { APP_VERIFY_DEEP_LINK_PREFIX } from '@lily/api/services/auth/constants'
import {
  checkMagicLinkAddressLimit,
  checkMagicLinkEmailLimits,
  createMagicLinkToken,
  normalizeEmail,
  validateEmail,
} from '@lily/api/services/auth/helpers/create-magic-link'
import { reviewerInstantCode } from '@lily/api/services/auth/helpers/reviewer-instant-login'
import { sendMagicLinkEmail } from '@lily/api/services/email/send-magic-link'
import type { EmailService } from '@lily/api/services/email/service'
import type { RateLimitExceededError } from '@lily/api/services/rate-limiter/errors'
import type { RateLimiterService } from '@lily/api/services/rate-limiter/service'
import { AuthError, type LanguageCode } from '@lily/shared'
import type { MagicLinkRequest, MagicLinkSentResponse } from '@lily/shared/auth'
import { clientAddress } from '@lily/shared/services/http/client-ip'
import {
  Array,
  Config,
  Console,
  Context,
  Effect,
  Layer,
  Match,
  Option,
  pipe,
  String as Str,
} from 'effect'
import type { SqlError } from 'effect/sql/SqlError'
import qrcode from 'qrcode-terminal'

export class MagicLinkConfig extends Context.Service<
  MagicLinkConfig,
  {
    readonly disableVerification: boolean
    readonly reviewerEmails: ReadonlyArray<string>
  }
>()('MagicLinkConfig') {}

const parseReviewerEmails = (raw: string): ReadonlyArray<string> =>
  pipe(
    raw,
    Str.split(','),
    Array.map(Str.trim),
    Array.filter((s) => s.length > 0),
    Array.map(normalizeEmail)
  )

export const MagicLinkConfigLive = Layer.effect(
  MagicLinkConfig,
  Effect.gen(function* () {
    const disableVerification = yield* Config.Boolean(
      'DISABLE_MAGIC_LINK_VERIFICATION'
    )
    const reviewerEmailsRaw = yield* Config.String('REVIEWER_EMAILS').pipe(
      Config.withDefault('')
    )
    return {
      disableVerification,
      reviewerEmails: parseReviewerEmails(reviewerEmailsRaw),
    }
  })
)

// Once per process, so a deployment whose edge sets no `x-real-ip` says so
// without a line per sign-in.
const warnNoAddress = Effect.runSync(
  Effect.cached(
    Effect.logWarning(
      'POST /auth/magic-link got no client address (x-real-ip), so sign-in links count only against the limits of their email'
    )
  )
)

const emailNotSent = (language: LanguageCode) =>
  new AuthError({
    message: Match.value(language).pipe(
      Match.when(
        'fr',
        () => "Impossible d'envoyer l'e-mail de connexion. Veuillez réessayer."
      ),
      Match.when(
        'en',
        () => "We couldn't send the sign-in email. Please try again."
      ),
      Match.exhaustive
    ),
  })

export const sendMagicLink = (
  { email, language }: MagicLinkRequest,
  headers: {
    readonly 'x-real-ip'?: string | undefined
    readonly 'cf-connecting-ip'?: string | undefined
  }
): Effect.Effect<
  MagicLinkSentResponse,
  AuthError | SqlError | RateLimitExceededError,
  | MagicLinkRepository
  | RateLimiterService
  | MagicLinkConfig
  | EmailService
  | Alerter
> =>
  Effect.gen(function* () {
    const { disableVerification, reviewerEmails } = yield* MagicLinkConfig

    const normalized = normalizeEmail(email)

    yield* validateEmail(normalized)

    // The client IP is checked first, so a source over its limit is turned
    // away before it can spend the address's own quota.
    yield* Option.match(clientAddress(headers), {
      onNone: () => warnNoAddress,
      onSome: checkMagicLinkAddressLimit,
    })
    yield* checkMagicLinkEmailLimits(normalized)

    const { token } = yield* createMagicLinkToken(normalized)

    const deepLink = `${APP_VERIFY_DEEP_LINK_PREFIX}${token}`

    // Allowlisted reviewer emails (App Store / Play Store reviewers) skip the
    // email step and receive the token inline so they can log in without
    // accessing an external mailbox. The global disableVerification flag is
    // intentionally separate — never enable it in production.
    const reviewerCode = yield* reviewerInstantCode({
      reviewerEmails,
      normalized,
      token,
      path: 'app',
    })
    if (Option.isSome(reviewerCode)) {
      return {
        message: 'If an account exists, a magic link has been sent.',
        instantCode: reviewerCode.value,
      }
    }

    if (disableVerification) {
      yield* Console.log(
        '⚠️ Magic link verification disabled - returning instant code'
      )
      return {
        message: 'If an account exists, a magic link has been sent.',
        instantCode: token,
      }
    }

    if (process.env.NODE_ENV === 'development') {
      yield* Console.log(`xcrun simctl openurl booted ${deepLink}`)
      yield* Console.log(`\n${'='.repeat(50)}`)
      yield* Console.log('🔗 Magic Link Deep Link:')
      yield* Console.log('='.repeat(50))
      yield* Console.log('📱 Scan this QR code with your device:')
      qrcode.generate(deepLink, { small: true })
      yield* Console.log(`${'='.repeat(50)}\n`)
    }

    const emailLanguage = pipe(
      Option.fromNullishOr(language),
      Option.getOrElse((): LanguageCode => 'en')
    )

    // Every address gets a link (sign-in doubles as sign-up), so reporting a
    // failed send reveals nothing about which accounts exist.
    yield* sendMagicLinkEmail({
      email: normalized,
      token,
      callbackUrl: `${APP_VERIFY_DEEP_LINK_PREFIX}${token}`,
      language: emailLanguage,
    }).pipe(
      Effect.catchTags({
        EmailSendError: (e) =>
          Effect.flatMap(Alerter, (alerter) =>
            logAndAlertWarning(
              alerter,
              'auth',
              'Magic link email send failed',
              {
                error: String(e).slice(0, 300),
              }
            )
          ).pipe(Effect.andThen(Effect.fail(emailNotSent(emailLanguage)))),
        EmailConfigError: (e) =>
          Effect.flatMap(Alerter, (alerter) =>
            logAndAlertWarning(
              alerter,
              'auth',
              'Magic link email config error',
              { error: String(e).slice(0, 300) }
            )
          ).pipe(Effect.andThen(Effect.fail(emailNotSent(emailLanguage)))),
        ConfigError: (e) =>
          Effect.logWarning('[auth] Magic link config error', {
            error: String(e),
          }).pipe(Effect.andThen(Effect.fail(emailNotSent(emailLanguage)))),
      })
    )

    return { message: 'If an account exists, a magic link has been sent.' }
  }).pipe(Effect.withSpan('AuthService.sendMagicLink'))
