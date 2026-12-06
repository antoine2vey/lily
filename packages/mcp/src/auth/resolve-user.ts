import { ApiClient, CurrentJwt } from '@lily/mcp/api-client'
import {
  type ClientKind,
  clientKindOf,
  Decision,
  decide,
  type HttpChallenge,
  httpChallengeOf,
  type Refusal,
  refusalText,
  Target,
  TokenState,
} from '@lily/mcp/auth/challenge'
import type { UserApiCredentials } from '@lily/mcp/auth/oauth-repository'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import { OAuthError, OAuthService } from '@lily/mcp/auth/oauth-service'
import type { ExternalServiceError } from '@lily/shared'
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
} from 'effect'

/**
 * Decode the `exp` claim from a JWT payload without signature verification.
 * This is a heuristic for proactive refresh only — the API server is the
 * authoritative verifier of JWT validity and signature.
 */
const getJwtExp = (jwt: string): Option.Option<number> => {
  const parts = EffectString.split(jwt, '.')
  return pipe(
    Array.get(parts, 1),
    Option.flatMap((payload) => {
      try {
        const json = JSON.parse(atob(payload)) as { exp?: number }
        return Option.fromNullishOr(json.exp)
      } catch {
        return Option.none()
      }
    })
  )
}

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
  creds: UserApiCredentials
) {
  const apiClient = yield* ApiClient
  const repo = yield* OAuthRepository

  const result = yield* apiClient.refreshToken(creds.apiRefreshToken)

  yield* repo.upsertUserApiCredentials({
    userId: creds.userId,
    apiJwt: result.accessToken,
    apiRefreshToken: result.refreshToken,
  })

  return result.accessToken
})

/**
 * Refresh the API JWT for a user if it's expired.
 * Called from the OAuth token refresh endpoint.
 */
export const refreshApiJwtIfNeeded = Effect.fn('MCP.refreshApiJwtIfNeeded')(
  function* (userId: string) {
    const repo = yield* OAuthRepository
    const maybeCreds = yield* repo.getUserApiCredentials(userId)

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
 * The API rotates the refresh token on use, so of two requests that renew
 * the same credentials at once, the API refuses one. That one reads the
 * credentials the other stored.
 */
const renewedElsewhere = Effect.fn('MCP.renewedElsewhere')(function* (
  used: UserApiCredentials
) {
  const repo = yield* OAuthRepository
  const stored = yield* repo.getUserApiCredentials(used.userId)
  return yield* pipe(
    stored,
    Option.filter(
      (creds) =>
        creds.apiRefreshToken !== used.apiRefreshToken &&
        !isJwtExpired(creds.apiJwt)
    ),
    Effect.fromOption,
    Effect.mapBoth({
      onFailure: () => TokenState.ApiSessionEnded(),
      onSuccess: (creds): ApiJwt => Result.succeed(creds.apiJwt),
    })
  )
})

/**
 * The user's API JWT, renewed when it expired. It succeeds with the failure
 * when the API is down, so the tool reports it to the model, and fails only
 * when the user has to sign in again.
 */
const apiSession = Effect.fn('MCP.apiSession')(function* (userId: string) {
  const repo = yield* OAuthRepository
  const stored = yield* repo.getUserApiCredentials(userId)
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
        ? renewedElsewhere(creds)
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
     * The user's API JWT, or the failure of the API that could not renew
     * it. `None` when the request calls no tool and reads no resource.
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

// `decide` refuses every request whose token is not valid, so the fallback
// is unreachable. It keeps a request without a connection out all the same.
const refused = (
  targets: ReadonlyArray<Target>,
  token: TokenState,
  clientKind: ClientKind
) =>
  Admission.Refused({
    challenge: pipe(
      httpChallengeOf(
        Array.map(targets, (target) => decide(target, token, clientKind))
      ),
      Option.getOrElse(() =>
        Decision.Challenge401({ description: Option.none() })
      )
    ),
  })

const anyMessage = [Target.Open()]

type BearerGrant = Effect.Success<
  ReturnType<OAuthService['Service']['validateBearerToken']>
>

const admitGranted = Effect.fn('MCP.admitGranted')(function* (
  granted: BearerGrant,
  readTargets: Effect.Effect<ReadonlyArray<Target>>
) {
  const { userId, scopes, clientRedirectUris } = granted
  const clientKind = clientKindOf(clientRedirectUris)
  const token = TokenState.Valid({ scopes })
  const targets = yield* readTargets
  const decisions = Array.map(targets, (target) =>
    decide(target, token, clientKind)
  )
  if (Option.isSome(httpChallengeOf(decisions))) {
    return refused(targets, token, clientKind)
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

  return yield* apiSession(userId).pipe(
    Effect.map((apiJwt) =>
      Admission.Admitted({
        connection: { userId, scopes, clientKind, apiJwt: Option.some(apiJwt) },
      })
    ),
    Effect.catchTags({
      NoApiSession: (state) =>
        Effect.succeed(refused(targets, state, clientKind)),
      ApiSessionEnded: (state) =>
        Effect.succeed(refused(targets, state, clientKind)),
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
    return refused(anyMessage, TokenState.Missing(), 'standard')
  }

  return yield* oauthService.validateBearerToken(bearer.value).pipe(
    Effect.flatMap((granted) => admitGranted(granted, readTargets)),
    Effect.catchTags({
      AccessTokenNotFound: () =>
        Effect.succeed(refused(anyMessage, TokenState.Unknown(), 'standard')),
      AccessTokenExpired: () =>
        Effect.succeed(refused(anyMessage, TokenState.Expired(), 'standard')),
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
      return Result.fail(Decision.Challenge401({ description: Option.none() }))
    }
    const { userId, scopes, clientKind, apiJwt } = connection.value
    const decision = decide(target, TokenState.Valid({ scopes }), clientKind)
    if (decision._tag !== 'Allow') {
      return Result.fail(decision)
    }
    if (Option.isNone(apiJwt)) {
      return Result.fail(Decision.Challenge401({ description: Option.none() }))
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
