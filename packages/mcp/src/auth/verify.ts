import { ApiClient } from '@lily/mcp/api-client'
import { isScopedTo } from '@lily/mcp/auth/api-jwt'
import { errorPage } from '@lily/mcp/auth/html'
import { browserLanguage, variesWithLanguage } from '@lily/mcp/auth/language'
import { OAuthService } from '@lily/mcp/auth/oauth-service'
import {
  cookieOptions,
  open,
  PENDING_COOKIE,
  type PendingAuthorization,
  PendingSecret,
} from '@lily/mcp/auth/pending-authorization'
import { McpServerUrl } from '@lily/mcp/config'
import type { LanguageCode } from '@lily/shared'
import { DateTime, Effect, identity, Match, Option, Schema } from 'effect'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'

/** What the emailed link's page says when the sign-in stops, in its language. */
export const FAILURES = {
  en: {
    heading: 'Authentication failed',
    missingCode: 'Missing verification code',
    sameBrowser:
      'This link must be opened in the same browser where you started connecting. Go back to that browser and request a new link.',
    invalidCode: 'Invalid or expired code',
    apiError: (status: number) => `API error (${status})`,
    unavailable: 'Service unavailable. Please try again.',
  },
  fr: {
    heading: 'Échec de la connexion',
    missingCode: 'Code de vérification manquant',
    sameBrowser:
      'Ce lien doit être ouvert dans le navigateur où vous avez commencé la connexion. Retournez dans ce navigateur et demandez un nouveau lien.',
    invalidCode: 'Code invalide ou expiré',
    apiError: (status: number) => `Erreur de l’API (${status})`,
    unavailable: 'Service indisponible. Veuillez réessayer.',
  },
} satisfies Record<LanguageCode, unknown>

/**
 * Handles GET /verify — magic link callback.
 *
 * The emailed link carries only the pending authorization id and the magic
 * link code. The OAuth request itself comes from the signed cookie set by
 * POST /confirm, so the link completes only in the browser that asked for it.
 *
 * Flow:
 * 1. Matches the cookie against the pending id in the URL
 * 2. Calls ApiClient.issueServiceToken to validate the magic link and
 *    obtain an API JWT limited to the scopes of the authorization, with the
 *    user profile. An email without an account gets one, in the zone and
 *    language the consent page sent
 * 3. Creates an OAuth authorization code that keeps that API session. The
 *    code exchange makes it the session of this user and client, so an
 *    authorization the client never redeems changes nothing
 * 4. Redirects back to the MCP client with the auth code
 */
export const verifyHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  const serverUrl = yield* McpServerUrl
  const url = new URL(request.url, serverUrl)
  const params = url.searchParams

  const code = params.get('code')
  const pendingId = params.get('pending')

  const secret = yield* PendingSecret
  const nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe())
  const pending = Option.fromNullishOr(request.cookies[PENDING_COOKIE]).pipe(
    Option.flatMap((sealed) => open(secret, sealed, nowMs)),
    Option.filter((pending) => pending.id === pendingId)
  )
  const { language, mark } = Option.match(
    Option.flatMap(pending, ({ language }) => Option.fromUndefinedOr(language)),
    {
      onNone: () => ({
        language: browserLanguage(request.headers['accept-language']),
        mark: variesWithLanguage,
      }),
      onSome: (language) => ({
        language,
        mark: identity<HttpServerResponse.HttpServerResponse>,
      }),
    }
  )
  const failures = FAILURES[language]
  const failure = (message: string) =>
    mark(errorPage({ language, heading: failures.heading, message }))

  if (!code || !pendingId) {
    return failure(failures.missingCode)
  }
  if (Option.isNone(pending)) {
    return failure(failures.sameBrowser)
  }

  return yield* completeSignIn(pending.value, code).pipe(
    Effect.map((redirect) =>
      HttpServerResponse.redirect(redirect, { status: 302 }).pipe(
        HttpServerResponse.expireCookieUnsafe(
          PENDING_COOKIE,
          cookieOptions(serverUrl)
        )
      )
    ),
    Effect.catchTags({
      SessionScopeMismatch: () => Effect.succeed(failure(failures.unavailable)),
      ExternalServiceError: ({ statusCode }) =>
        Effect.succeed(
          failure(
            Match.value(statusCode).pipe(
              Match.when(401, () => failures.invalidCode),
              Match.when(404, () => failures.invalidCode),
              Match.when(Match.number, failures.apiError),
              Match.orElse(() => failures.unavailable)
            )
          )
        ),
      SqlError: () => Effect.succeed(failure(failures.unavailable)),
    })
  )
}).pipe(Effect.withSpan('MCP.verify'))

/** The API session does not carry the scopes the user granted. */
export class SessionScopeMismatch extends Schema.TaggedError<
  SessionScopeMismatch,
  { readonly brand: unique symbol }
>()('SessionScopeMismatch', {}) {}

/**
 * Trades a magic link code for an API session and returns where the browser
 * goes next: the client's redirect URI with an authorization code that keeps
 * that session.
 */
export const completeSignIn = (pending: PendingAuthorization, code: string) =>
  Effect.gen(function* () {
    const apiClient = yield* ApiClient
    const oauthService = yield* OAuthService
    const {
      clientId,
      redirectUri,
      codeChallenge,
      scopes,
      state,
      resource,
      timezone,
      language,
    } = pending

    const authResponse = yield* apiClient.issueServiceToken({
      magicLinkCode: code,
      scopes,
      timezone,
      language,
    })

    if (!isScopedTo(authResponse.accessToken, scopes)) {
      yield* Effect.logWarning(
        'The API session does not carry the scopes of the authorization, so sign-in stops'
      ).pipe(Effect.annotateLogs({ clientId, scopes }))
      return yield* new SessionScopeMismatch()
    }

    const authCode = yield* oauthService.createAuthorizationCode({
      clientId,
      userId: authResponse.user.id,
      redirectUri,
      codeChallenge,
      scopes,
      ...(state != null ? { state } : {}),
      ...(resource != null ? { resource } : {}),
      apiSession: {
        apiJwt: authResponse.accessToken,
        apiRefreshToken: authResponse.refreshToken,
      },
    })

    const redirectUrl = new URL(redirectUri)
    redirectUrl.searchParams.set('code', authCode)
    if (state) {
      redirectUrl.searchParams.set('state', state)
    }

    return redirectUrl.toString()
  })
