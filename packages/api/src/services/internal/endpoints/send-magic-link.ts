import type { MagicLinkRepository } from '@lily/api/repositories/magic-link.repository'
import type { Alerter } from '@lily/api/services/alerting'
import { MagicLinkConfig } from '@lily/api/services/auth/endpoints/send-magic-link'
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
import type {
  InternalMagicLinkRequest,
  InternalMagicLinkSent,
} from '@lily/api/services/internal/api'
import type { RateLimitExceededError } from '@lily/api/services/rate-limiter/errors'
import type { RateLimiterService } from '@lily/api/services/rate-limiter/service'
import type { AuthError } from '@lily/shared'
import { Console, Effect, Option } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

/**
 * Sends a magic link email with a custom callback URL.
 *
 * Called by the MCP server to start its sign-in. The callback URL points back
 * to the MCP's /verify endpoint, so the link returns the user to the OAuth
 * flow. Every valid address gets a link, as in the app: the link signs in an
 * existing account and creates a new one. The answer and the work done are
 * the same either way, so the endpoint reveals no account.
 *
 * An address on `REVIEWER_EMAILS` gets no email. Its code goes back to the
 * MCP server in `instantCode`, as the app's sign-in returns it, after the
 * same limits, and every use raises an alert.
 *
 * Security: Only callable with valid service secret — the callback URL
 * is not user-controlled since this endpoint is behind ServiceAuthentication.
 */
export const sendInternalMagicLink = (
  input: InternalMagicLinkRequest
): Effect.Effect<
  typeof InternalMagicLinkSent.Type,
  AuthError | SqlError | RateLimitExceededError,
  | MagicLinkRepository
  | RateLimiterService
  | EmailService
  | MagicLinkConfig
  | Alerter
> =>
  Effect.gen(function* () {
    const { reviewerEmails } = yield* MagicLinkConfig
    const normalized = normalizeEmail(input.email)

    yield* validateEmail(normalized)

    yield* Option.match(Option.fromUndefinedOr(input.clientIp), {
      onNone: () => Effect.void,
      onSome: checkMagicLinkAddressLimit,
    })
    yield* checkMagicLinkEmailLimits(normalized)

    const { token } = yield* createMagicLinkToken(normalized)

    const reviewerCode = yield* reviewerInstantCode({
      reviewerEmails,
      normalized,
      token,
      path: 'mcp',
    })
    if (Option.isSome(reviewerCode)) {
      return { message: 'Magic link sent', instantCode: reviewerCode.value }
    }

    const fullCallbackUrl = input.callbackUrl.includes('?')
      ? `${input.callbackUrl}&code=${token}`
      : `${input.callbackUrl}?code=${token}`

    if (process.env.NODE_ENV === 'development') {
      yield* Console.log(`\n${'='.repeat(50)}`)
      yield* Console.log('Internal magic link:')
      yield* Console.log(fullCallbackUrl)
      yield* Console.log(`${'='.repeat(50)}\n`)
    }

    // Send email (swallow errors to prevent email enumeration)
    yield* sendMagicLinkEmail({
      email: normalized,
      token,
      callbackUrl: fullCallbackUrl,
      language: input.language ?? 'en',
    }).pipe(
      Effect.catchTags({
        EmailSendError: (e) =>
          Effect.logWarning('[internal] Magic link email send failed', {
            email: normalized,
            error: String(e),
          }),
        EmailConfigError: (e) =>
          Effect.logWarning('[internal] Magic link email config error', {
            email: normalized,
            error: String(e),
          }),
        ConfigError: (e) =>
          Effect.logWarning('[internal] Magic link config error', {
            email: normalized,
            error: String(e),
          }),
      })
    )

    return { message: 'Magic link sent' }
  }).pipe(Effect.withSpan('InternalService.sendMagicLink'))
