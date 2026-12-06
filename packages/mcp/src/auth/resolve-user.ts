import { ApiClient, CurrentJwt } from '@lily/mcp/api-client'
import {
  type ClientKind,
  clientKindOf,
  decide,
  type HttpChallenge,
  httpChallengeOf,
  type InvalidToken,
  type Refusal,
  refusalText,
  type Target,
  TokenState,
  unauthorized,
} from '@lily/mcp/auth/challenge'
import {
  type ConnectionApiCredentials,
  type ConnectionKey,
  OAuthRepository,
} from '@lily/mcp/auth/oauth-repository'
import { OAuthError, OAuthService } from '@lily/mcp/auth/oauth-service'
import type { ExternalServiceError } from '@lily/shared'
import type { Scope } from '@lily/shared/auth'
import {
  Array,
  Context,
  Data,
  DateTime,
  Effect,
  String as EffectString,
  Option,
  pipe,
  Result,
  Schema,
} from 'effect'

const ApiJwtClaims = Schema.fromJsonString(
  Schema.Struct({
    exp: Schema.optionalKey(Schema.Finite),
    scope: Schema.optionalKey(Schema.String),
  })
)

/**
 * The claims of an API JWT, decoded without signature verification. The API
 * server is the authoritative verifier: `exp` only renews the token early,
 * and `scope` only checks what the API issued.
 */
const claimsOf = (jwt: string) =>
  pipe(
    Array.get(EffectString.split(jwt, '.'), 1),
    Option.flatMap((payload) => {
      try {
        return Option.some(atob(payload))
      } catch {
        return Option.none()
      }
    }),
    Option.flatMap(Schema.decodeUnknownOption(ApiJwtClaims))
  )

const getJwtExp = (jwt: string): Option.Option<number> =>
  Option.flatMap(claimsOf(jwt), (claims) => Option.fromNullishOr(claims.exp))

/**
 * Whether the API signed `jwt` for exactly `scopes`. An API that predates
 * scoped sessions ignores them and signs an app token, which the server must
 * not keep for a connection.
 */
export const isScopedTo = (
  jwt: string,
  scopes: ReadonlyArray<Scope>
): boolean =>
  pipe(
    claimsOf(jwt),
    Option.flatMap((claims) => Option.fromNullishOr(claims.scope)),
    Option.map(EffectString.split(' ')),
    Option.exists(
      (claimed) =>
        Array.every(claimed, (scope) => Array.contains(scopes, scope)) &&
        Array.every(scopes, (scope) => Array.contains(claimed, scope))
    )
  )

/**
 * Compute JWT expiry status in a single pass: parses `exp` once,
 * reads the clock once, and returns the expired flag.
 */
const isJwtExpired = (jwt: string): boolean => {
  const nowSeconds = Math.floor(
    DateTime.toEpochMillis(DateTime.nowUnsafe()) / 1000
  )
  return pipe(
    getJwtExp(jwt),
    Option.match({
      onNone: () => true,
      onSome: (exp) => exp <= nowSeconds,
    })
  )
}

/**
 * Refresh the API JWT via POST /api/v1/auth/refresh (no JWT required)
 * and persist the new credentials.
 */
const refreshApiJwt = Effect.fn('MCP.refreshApiJwt')(function* (
  creds: ConnectionApiCredentials
) {
  const apiClient = yield* ApiClient
  const repo = yield* OAuthRepository

  const result = yield* apiClient.refreshToken(creds.apiRefreshToken)

  yield* repo.upsertConnectionApiCredentials({
    userId: creds.userId,
    clientId: creds.clientId,
    apiJwt: result.accessToken,
    apiRefreshToken: result.refreshToken,
  })

  return result.accessToken
})

/**
 * Refresh the API JWT of a connection if it's expired.
 * Called from the OAuth token refresh endpoint.
 */
export const refreshApiJwtIfNeeded = Effect.fn('MCP.refreshApiJwtIfNeeded')(
  function* (connection: ConnectionKey) {
    const repo = yield* OAuthRepository
    const maybeCreds = yield* repo.getConnectionApiCredentials(connection)

    yield* Option.match(maybeCreds, {
      onNone: () => Effect.void,
      onSome: (creds) =>
        isJwtExpired(creds.apiJwt)
          ? refreshApiJwt(creds).pipe(
              Effect.catchTag('ExternalServiceError', (err) =>
                err.statusCode === 401
                  ? Effect.fail(
                      new OAuthError({
                        error: 'api_refresh_failed',
                        error_description:
                          'API token refresh failed — please re-authenticate',
                      })
                    )
                  : Effect.die(err)
              ),
              Effect.asVoid
            )
          : Effect.void,
    })
  }
)

type ApiJwt = Result.Result<string, ExternalServiceError>

/**
 * The connection's API JWT, renewed when it expired. It succeeds with the
 * failure when the API is down, so the tool reports it to the model, and
 * fails only when the user has to sign in again. A connection signed in
 * before it had its own API session has none, and signs in again. Two
 * requests may renew the same credentials at once: the API accepts a rotated
 * refresh token again for 60 seconds, so both get a session.
 */
const apiSession = Effect.fn('MCP.apiSession')(function* (
  connection: ConnectionKey
) {
  const repo = yield* OAuthRepository
  const stored = yield* repo.getConnectionApiCredentials(connection)
  if (Option.isNone(stored)) {
    return yield* Effect.fail(TokenState.NoApiSession())
  }
  const creds = stored.value
  if (!isJwtExpired(creds.apiJwt)) {
    const current: ApiJwt = Result.succeed(creds.apiJwt)
    return current
  }
  return yield* refreshApiJwt(creds).pipe(
    Effect.map((jwt): ApiJwt => Result.succeed(jwt)),
    Effect.catchTag('ExternalServiceError', (err) =>
      err.statusCode === 401
        ? Effect.fail(TokenState.ApiSessionEnded())
        : Effect.succeed<ApiJwt>(Result.fail(err))
    )
  )
})

/** The signed-in AI client behind one HTTP request. The endpoint guard resolves it once. */
export class Connection extends Context.Service<
  Connection,
  {
    readonly userId: string
    readonly scopes: ReadonlyArray<string>
    readonly clientKind: ClientKind
    /**
     * The connection's API JWT, or the failure of the API that could not
     * renew it. `None` when the request calls no tool and reads no resource.
     */
    readonly apiJwt: Option.Option<ApiJwt>
  }
>()('Connection') {}

export type Admission = Data.TaggedEnum<{
  Refused: { readonly challenge: HttpChallenge }
  Admitted: { readonly connection: Connection['Service'] }
}>
export const Admission = Data.taggedEnum<Admission>()

const bearerOf = (authorization: string | undefined): Option.Option<string> =>
  pipe(
    Option.fromNullishOr(authorization),
    Option.filter(EffectString.startsWith('Bearer ')),
    Option.map(EffectString.slice(7))
  )

const refused = (token: InvalidToken) =>
  Admission.Refused({ challenge: unauthorized(token) })

type BearerGrant = Effect.Success<
  ReturnType<OAuthService['Service']['validateBearerToken']>
>

const admitGranted = Effect.fn('MCP.admitGranted')(function* (
  granted: BearerGrant,
  readTargets: Effect.Effect<ReadonlyArray<Target>>
) {
  const { userId, clientId, scopes, clientRedirectUris } = granted
  const clientKind = clientKindOf(clientRedirectUris)
  const token = TokenState.Valid({ scopes })
  const targets = yield* readTargets
  const decisions = Array.map(targets, (target) =>
    decide(target, token, clientKind)
  )
  const challenge = httpChallengeOf(decisions)
  if (Option.isSome(challenge)) {
    return Admission.Refused({ challenge: challenge.value })
  }

  const callsApi = Array.some(
    Array.zip(targets, decisions),
    ([target, decision]) => target._tag !== 'Open' && decision._tag === 'Allow'
  )
  if (!callsApi) {
    return Admission.Admitted({
      connection: { userId, scopes, clientKind, apiJwt: Option.none() },
    })
  }

  return yield* apiSession({ userId, clientId }).pipe(
    Effect.map((apiJwt) =>
      Admission.Admitted({
        connection: { userId, scopes, clientKind, apiJwt: Option.some(apiJwt) },
      })
    ),
    Effect.catchTags({
      NoApiSession: (state) => Effect.succeed(refused(state)),
      ApiSessionEnded: (state) => Effect.succeed(refused(state)),
    })
  )
})

/**
 * Decides what one request to the MCP endpoint gets, before the transport
 * dispatches it. `readTargets` runs only for a valid token, and the API is
 * called only when a message that needs it is allowed.
 */
export const admit = Effect.fn('MCP.admit')(function* (
  authorization: string | undefined,
  readTargets: Effect.Effect<ReadonlyArray<Target>>
) {
  const oauthService = yield* OAuthService

  const bearer = bearerOf(authorization)
  if (Option.isNone(bearer)) {
    return refused(TokenState.Missing())
  }

  return yield* oauthService.validateBearerToken(bearer.value).pipe(
    Effect.flatMap((granted) => admitGranted(granted, readTargets)),
    Effect.catchTags({
      AccessTokenNotFound: () => Effect.succeed(refused(TokenState.Unknown())),
      AccessTokenExpired: () => Effect.succeed(refused(TokenState.Expired())),
    })
  )
})

interface Authorized {
  readonly jwt: string
  readonly userId: string
}

/**
 * What a tool or a resource gets from the connection the guard resolved.
 * A request that did not pass the guard has no connection and is refused.
 */
export const authorizeCall = (
  target: Target
): Effect.Effect<Result.Result<Authorized, Refusal>, ExternalServiceError> =>
  Effect.gen(function* () {
    const connection = yield* Effect.serviceOption(Connection)
    if (Option.isNone(connection)) {
      return Result.fail(unauthorized(TokenState.Missing()))
    }
    const { userId, scopes, clientKind, apiJwt } = connection.value
    const decision = decide(target, TokenState.Valid({ scopes }), clientKind)
    if (decision._tag !== 'Allow') {
      return Result.fail(decision)
    }
    if (Option.isNone(apiJwt)) {
      return Result.fail(unauthorized(TokenState.Missing()))
    }
    const jwt = yield* Effect.fromResult(apiJwt.value)
    return Result.succeed({ jwt, userId })
  })

/**
 * Provide `CurrentJwt` to a resource read, failing unless the connection
 * may read `target`.
 */
export const provideAuth =
  (target: Target) =>
  <A, E, R>(
    self: Effect.Effect<A, E, R>
  ): Effect.Effect<
    A,
    E | OAuthError | ExternalServiceError,
    Exclude<R, CurrentJwt>
  > =>
    Effect.gen(function* () {
      const access = yield* authorizeCall(target)
      if (Result.isFailure(access)) {
        return yield* new OAuthError({
          error:
            access.failure._tag === 'Challenge401'
              ? 'invalid_token'
              : 'insufficient_scope',
          error_description: refusalText(access.failure),
        })
      }
      return yield* Effect.provideService(self, CurrentJwt, access.success.jwt)
    })
