import { ApiClient } from '@lily/mcp/api-client'
import { isScopedTo } from '@lily/mcp/auth/api-jwt'
import { OAuthService } from '@lily/mcp/auth/oauth-service'
import type { PendingAuthorization } from '@lily/mcp/auth/pending-authorization'
import { McpServerUrl } from '@lily/mcp/config'
import { Effect, Schema } from 'effect'

/** The API session does not carry the scopes the user granted. */
export class SessionScopeMismatch extends Schema.TaggedError<
  SessionScopeMismatch,
  { readonly brand: unique symbol }
>()('SessionScopeMismatch', {}) {}

/**
 * Trades a magic link code for an API session and returns where the browser
 * goes next: the client's redirect URI with an authorization code that keeps
 * that session, and Lily's issuer in `iss` (RFC 9207).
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
    redirectUrl.searchParams.set('iss', yield* McpServerUrl)

    return redirectUrl.toString()
  })
