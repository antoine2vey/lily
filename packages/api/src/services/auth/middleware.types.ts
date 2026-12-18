import { ServiceUnavailableError, UnauthorizedError } from '@lily/shared'
import {
  SCOPES_SUPPORTED,
  type Scope,
  type UserProfile,
} from '@lily/shared/auth'
import { Array, Context, Data, Option, Order, Schema } from 'effect'
import {
  HttpApiMiddleware,
  HttpApiSchema,
  HttpApiSecurity,
} from 'effect/http-api'

export class CurrentUser extends Context.Service<CurrentUser, UserProfile>()(
  'CurrentUser'
) {}

/**
 * What an access token may reach. `App` is the first-party app, whose token
 * carries no `scope` claim. `Connection` is a signed-in AI client, held to
 * the scopes its token names.
 */
export type Grant = Data.TaggedEnum<{
  App: Record<never, never>
  Connection: { readonly scopes: ReadonlySet<Scope> }
}>
export const Grant = Data.taggedEnum<Grant>()

/**
 * The scopes a token is signed and stored with. `None` is the app's own
 * session. It is the `Grant` an issuer writes, and `grantOf` reads it back.
 */
export type GrantScopes = Option.Option<Array.NonEmptyReadonlyArray<Scope>>

const SUPPORTED_ORDER = Order.mapInput(Order.Number, (scope: Scope) =>
  SCOPES_SUPPORTED.indexOf(scope)
)

/**
 * Each scope once, in `SCOPES_SUPPORTED` order, so a claim and a stored list
 * never repeat one. It never drops a scope, so a connection's grant can
 * never become the app's.
 */
export const normalizeGrantScopes = (scopes: GrantScopes): GrantScopes =>
  Option.map(scopes, (names) =>
    Array.sort(Array.dedupe(names), SUPPORTED_ORDER)
  )

export const grantOf = (scopes: GrantScopes): Grant =>
  Option.match(scopes, {
    onNone: () => Grant.App(),
    onSome: (names) => Grant.Connection({ scopes: new Set(names) }),
  })

export class CurrentGrant extends Context.Service<CurrentGrant, Grant>()(
  'CurrentGrant'
) {}

/**
 * What an endpoint asks of a `Connection`: one scope, or `'app-only'` when no
 * scope opens it.
 */
export const EndpointScope = Schema.Literals([...SCOPES_SUPPORTED, 'app-only'])
export type EndpointScope = typeof EndpointScope.Type

export class InsufficientScopeError extends Schema.TaggedError<
  InsufficientScopeError,
  { readonly brand: unique symbol }
>()(
  'InsufficientScopeError',
  {
    message: Schema.String,
    required: EndpointScope,
  },
  { httpApiStatus: 403 }
) {}

const challengeFor = (required: EndpointScope): string =>
  required === 'app-only'
    ? 'Bearer error="insufficient_scope"'
    : `Bearer error="insufficient_scope", scope="${required}"`

/** `InsufficientScopeError` with the RFC 6750 §3.1 challenge as a header. */
const InsufficientScopeResponse = InsufficientScopeError.pipe(
  HttpApiSchema.encodeToWithHeaders(
    {
      body: InsufficientScopeError,
      // Optional: OpenAPI merges this 403 with each endpoint's own refusals,
      // and it cannot scope a header to one of them.
      headers: { 'www-authenticate': Schema.optionalKey(Schema.String) },
    },
    {
      decode: ({ body }) => body,
      encode: (error) => ({
        body: error,
        headers: { 'www-authenticate': challengeFor(error.required) },
      }),
    }
  )
)

export class Authentication extends HttpApiMiddleware.Service<
  Authentication,
  { provides: CurrentUser | CurrentGrant }
>()('Authentication', {
  error: [
    UnauthorizedError,
    ServiceUnavailableError,
    InsufficientScopeResponse,
  ],
  security: {
    bearer: HttpApiSecurity.bearer,
  },
}) {}
