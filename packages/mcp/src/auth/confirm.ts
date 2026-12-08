import { ApiClient } from '@lily/mcp/api-client'
import { parseAuthorizationRequest } from '@lily/mcp/auth/authorization-request'
import { completeSignIn } from '@lily/mcp/auth/complete-sign-in'
import { browserLanguage, formLanguage } from '@lily/mcp/auth/language'
import {
  cookieOptions,
  PENDING_COOKIE,
  PENDING_TTL,
  type PendingAuthorization,
  PendingSecret,
  seal,
} from '@lily/mcp/auth/pending-authorization'
import { REFUSALS, refusalOf } from '@lily/mcp/auth/refusals'
import { McpServerUrl } from '@lily/mcp/config'
import { EmailAddress, type LanguageCode, ZoneName } from '@lily/shared'
import { clientAddress } from '@lily/shared/services/http/client-ip'
import { IpAddress } from '@lily/shared/services/http/ip-address'
import { Console, DateTime, Effect, Option, pipe, Schema, String } from 'effect'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'

const minutes = (count: number) => (count === 1 ? 'minute' : 'minutes')

/** What the consent form shows when Lily sends no link, in its language. */
export const MESSAGES = {
  en: {
    emailRequired: 'Email is required',
    invalidEmail: 'Enter a valid email address.',
    tooManyLinks: (wait: number) =>
      `Too many sign-in links were requested. Wait ${wait} ${minutes(wait)}, then try again.`,
    tooManyLinksLater:
      'Too many sign-in links were requested. Please wait and try again later.',
    failed: 'Request failed. Please try again.',
  },
  fr: {
    emailRequired: 'L’adresse e-mail est obligatoire',
    invalidEmail: 'Saisissez une adresse e-mail valide.',
    tooManyLinks: (wait: number) =>
      `Trop de liens de connexion ont été demandés. Patientez ${wait} ${minutes(wait)}, puis réessayez.`,
    tooManyLinksLater:
      'Trop de liens de connexion ont été demandés. Patientez, puis réessayez plus tard.',
    failed: 'La demande a échoué. Veuillez réessayer.',
  },
} satisfies Record<LanguageCode, unknown>

const decodeZone = Schema.decodeUnknownOption(ZoneName)
const decodeAddress = Schema.decodeUnknownOption(IpAddress)
const isEmailAddress = Schema.is(EmailAddress)

/**
 * Without the address of the browser, a link counts only against the limits
 * of its email. Logged once, so a deployment whose edge sets no `x-real-ip`
 * says so without a line per sign-in.
 */
const warnNoAddress = Effect.runSync(
  Effect.cached(
    Effect.logWarning(
      'POST /confirm got no client address (x-real-ip), so sign-in links count only against the limits of their email'
    )
  )
)

/** The browser's address for the per-address limit, when the edge says it. */
const browserAddress = (request: HttpServerRequest.HttpServerRequest) =>
  Option.flatMap(
    clientAddress({
      'x-real-ip': request.headers['x-real-ip'],
      'cf-connecting-ip': request.headers['cf-connecting-ip'],
    }),
    decodeAddress
  )

/**
 * Handles POST /confirm — email submission for magic link auth.
 *
 * Validates the OAuth request, then delegates magic link creation and
 * email sending to the API server via ApiClient.sendMagicLink(), in the
 * language of the consent page. The validated request travels in a signed
 * cookie bound to this browser, not in the emailed link, with the browser's
 * zone and language for an account the link creates. A reviewer's address
 * signs in at once, and the answer names the redirect to the client.
 */
export const confirmHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  const form = new URLSearchParams(yield* request.text)
  const language = Option.getOrElse(formLanguage(form.get('language')), () =>
    browserLanguage(request.headers['accept-language'])
  )
  const messages = MESSAGES[language]
  const refusals = REFUSALS[language]

  return yield* sendLink(request, form, language).pipe(
    Effect.catchTags({
      OAuthError: (err) =>
        HttpServerResponse.json(
          { error: refusalOf(language, err) },
          { status: 400 }
        ),
      TooManyDocumentFetches: ({ headers }) =>
        HttpServerResponse.json(
          { error: refusals.tooManyFetches },
          { status: 429, headers }
        ),
      ApiRateLimitedError: ({ retryAfter }) =>
        Option.match(retryAfter, {
          onNone: () =>
            HttpServerResponse.json(
              { error: messages.tooManyLinksLater },
              { status: 429 }
            ),
          onSome: (seconds) =>
            HttpServerResponse.json(
              { error: messages.tooManyLinks(Math.ceil(seconds / 60)) },
              { status: 429, headers: { 'Retry-After': `${seconds}` } }
            ),
        }),
      SessionScopeMismatch: () =>
        HttpServerResponse.json({ error: messages.failed }, { status: 500 }),
      SqlError: () =>
        HttpServerResponse.json({ error: messages.failed }, { status: 500 }),
      ExternalServiceError: (err) =>
        Effect.flatMap(
          Effect.logError('POST /confirm failed', { error: err.message }),
          () =>
            HttpServerResponse.json({ error: messages.failed }, { status: 500 })
        ),
    })
  )
}).pipe(Effect.withSpan('MCP.confirm'))

const sendLink = (
  request: HttpServerRequest.HttpServerRequest,
  form: URLSearchParams,
  language: LanguageCode
) =>
  Effect.gen(function* () {
    const apiClient = yield* ApiClient
    const serverUrl = yield* McpServerUrl
    const url = new URL(request.url, serverUrl)

    const email = pipe(
      Option.fromNullishOr(form.get('email')),
      Option.map(String.trim),
      Option.getOrElse(() => '')
    )
    if (!email) {
      return yield* HttpServerResponse.json(
        { error: MESSAGES[language].emailRequired },
        { status: 400 }
      )
    }
    if (!isEmailAddress(email)) {
      return yield* HttpServerResponse.json(
        { error: MESSAGES[language].invalidEmail },
        { status: 400 }
      )
    }

    const authorization = yield* parseAuthorizationRequest(url.searchParams)
    const secret = yield* PendingSecret
    const timezone = decodeZone(form.get('timezone'))
    const pending: PendingAuthorization = {
      ...authorization,
      id: crypto.randomUUID(),
      expiresAt: DateTime.toEpochMillis(
        DateTime.addDuration(DateTime.nowUnsafe(), PENDING_TTL)
      ),
      language,
      ...Option.match(timezone, {
        onNone: () => ({}),
        onSome: (zone) => ({ timezone: zone }),
      }),
    }

    const callbackUrl = new URL(`${serverUrl}/verify`)
    callbackUrl.searchParams.set('pending', pending.id)

    if (process.env.NODE_ENV === 'development') {
      yield* Console.log(`\n${'='.repeat(50)}`)
      yield* Console.log('Callback URL (code will be appended by API):')
      yield* Console.log(callbackUrl.toString())
      yield* Console.log(`${'='.repeat(50)}\n`)
    }

    const address = browserAddress(request)
    if (Option.isNone(address)) {
      yield* warnNoAddress
    }

    const { instantCode } = yield* apiClient.sendMagicLink({
      email,
      callbackUrl: callbackUrl.toString(),
      language,
      ...Option.match(address, {
        onNone: () => ({}),
        onSome: (clientIp) => ({ clientIp }),
      }),
    })

    return yield* Option.match(Option.fromUndefinedOr(instantCode), {
      onNone: () =>
        Effect.map(
          HttpServerResponse.json({ message: 'Magic link sent' }),
          HttpServerResponse.setCookieUnsafe(
            PENDING_COOKIE,
            seal(secret, pending),
            {
              ...cookieOptions(serverUrl),
              maxAge: PENDING_TTL,
            }
          )
        ),
      // A reviewer's address gets the code instead of an email. It is spent
      // here, so it never reaches the browser, which gets only the redirect
      // that the emailed link would have led to.
      onSome: (code) =>
        Effect.flatMap(completeSignIn(pending, code), (redirect) =>
          HttpServerResponse.json({ redirect })
        ),
    })
  })
