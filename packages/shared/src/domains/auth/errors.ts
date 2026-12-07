import { Schema } from 'effect'

/**
 * Failure of an auth flow step: bad or expired magic link code, refresh
 * token or OAuth token, or a rejected username. Endpoints override the
 * status per declaration (`HttpApiSchema.status(401)` on the refresh and
 * session routes).
 */
export class AuthError extends Schema.TaggedError<
  AuthError,
  { readonly brand: unique symbol }
>()(
  'AuthError',
  {
    message: Schema.String,
  },
  { httpApiStatus: 400 }
) {}

/**
 * A connected client's write outside a product limit, such as a care
 * interval past a year. The message names the field and the limit. The app
 * is never refused this way.
 */
export class ConnectionLimitError extends Schema.TaggedError<
  ConnectionLimitError,
  { readonly brand: unique symbol }
>()(
  'ConnectionLimitError',
  {
    message: Schema.String,
  },
  { httpApiStatus: 400 }
) {}
