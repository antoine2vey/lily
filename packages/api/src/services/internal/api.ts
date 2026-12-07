import { ServiceAuthentication } from '@lily/api/services/internal/middleware'
import { RateLimitExceededError } from '@lily/api/services/rate-limiter/errors'
import { AuthError, LanguageCode } from '@lily/shared'
import { AuthResponse, Scope } from '@lily/shared/auth'
import { IpAddress } from '@lily/shared/services/http/ip-address'
import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'

export const ServiceTokenRequest = Schema.Struct({
  magicLinkCode: Schema.String,
  /**
   * The scopes the user granted the connection. The session is held to
   * them. Absent signs an app session, as before the field existed, so the
   * MCP server and the api can deploy in either order.
   */
  scopes: Schema.optionalKey(Schema.NonEmptyArray(Scope)),
  /**
   * The browser's zone and language, from the consent page. They apply only
   * when the magic link creates the account, as on the app's sign-up.
   */
  timezone: Schema.optionalKey(Schema.String),
  language: Schema.optionalKey(LanguageCode),
})

export type ServiceTokenRequest = typeof ServiceTokenRequest.Type

export const InternalMagicLinkRequest = Schema.Struct({
  email: Schema.String,
  callbackUrl: Schema.String.check(
    Schema.makeFilter(
      (url) => {
        try {
          const parsed = new URL(url)
          return parsed.protocol === 'https:' || parsed.protocol === 'http:'
        } catch {
          return false
        }
      },
      { message: 'callbackUrl must be a valid HTTP(S) URL' }
    )
  ),
  language: Schema.optional(LanguageCode),
  /**
   * The address of the browser that asked for the link. The link counts
   * against that address's quota, shared with the app's sign-in. Without
   * it, only the email's limits apply.
   */
  clientIp: Schema.optionalKey(IpAddress),
})

export type InternalMagicLinkRequest = typeof InternalMagicLinkRequest.Type

/**
 * `instantCode` comes only for an address on `REVIEWER_EMAILS`. That link is
 * not emailed, and the MCP server signs the reviewer in with its code.
 */
export const InternalMagicLinkSent = Schema.Struct({
  message: Schema.String,
  instantCode: Schema.optionalKey(Schema.String),
})

/**
 * Internal API group — service-to-service endpoints protected by X-Service-Secret.
 *
 * These endpoints are NOT accessible to regular users. They are called by
 * the MCP server (or other internal services) using a shared secret.
 */
export const InternalApi = HttpApiGroup.make('internal')
  .add(
    HttpApiEndpoint.post('issueServiceToken', '/service-token', {
      payload: ServiceTokenRequest,
      success: AuthResponse,
      error: AuthError.pipe(HttpApiSchema.status(400)),
    })
  )
  .add(
    HttpApiEndpoint.post('sendMagicLink', '/magic-link', {
      payload: InternalMagicLinkRequest,
      success: InternalMagicLinkSent,
      error: [
        AuthError.pipe(HttpApiSchema.status(400)),
        RateLimitExceededError,
      ],
    })
  )
  .prefix('/internal')
  .middleware(ServiceAuthentication)
