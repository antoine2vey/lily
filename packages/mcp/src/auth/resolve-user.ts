import { ApiClient, CurrentJwt } from '@lily/mcp/api-client'
import { isJwtExpired, isScopedTo, scopesOf } from '@lily/mcp/auth/api-jwt'
import {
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
import { type AuthFeature, authFeaturesOf } from '@lily/mcp/client-features'
import type { ExternalServiceError } from '@lily/shared'
import type { Scope } from '@lily/shared/auth'
import {
  Array,
  Cache,
  Context,
  Data,
  Duration,
  Effect,
  String as EffectString,
  Exit,
  Layer,
  Option,
  pipe,
  Result,
} from 'effect'

type ApiJwt = Result.Result<string, ExternalServiceError>

/** The API session one request uses. */
interface ApiSession {
  /** The scopes the session carries, which the API enforces. */
  readonly scopes: ReadonlyArray<Scope>
  /** Its JWT, or the failure of the API that could not renew it. */
  readonly apiJwt: ApiJwt
}

/** The API session a connection's row holds. */
interface StoredSession {
  readonly creds: ConnectionApiCredentials
  readonly scopes: ReadonlyArray<Scope>
}

const storedSession = Effect.fn('MCP.storedSession')(function* (
  connection: ConnectionKey
) {
  const repo = yield* OAuthRepository
  const stored = yield* repo.getConnectionApiCredentials(connection)
  if (Option.isNone(stored)) {
    return yield* Effect.fail(TokenState.NoApiSession())
  }
  const creds = stored.value
  const scopes = scopesOf(creds.apiJwt)
  if (Option.isNone(scopes)) {
    yield* Effect.logWarning(
      'The stored API session names no scope the server knows, so the connection signs in again'
    ).pipe(Effect.annotateLogs({ clientId: creds.clientId }))
    return yield* Effect.fail(TokenState.ApiSessionEnded())
  }
  return { creds, scopes: scopes.value }
})

/**
 * Renews the API session `creds`, which must keep exactly `scopes`. `None`
 * when another write replaced the connection's session first, a concurrent
 * renewal or a new authorization of the client, so this renewal is dropped.
 */
const renew = Effect.fn('MCP.renewApiSession')(function* (
  creds: ConnectionApiCredentials,
  scopes: ReadonlyArray<Scope>
) {
  const apiClient = yield* ApiClient
  const repo = yield* OAuthRepository

  const renewed = yield* apiClient.refreshToken(creds.apiRefreshToken)
  if (!isScopedTo(renewed.accessToken, scopes)) {
    yield* Effect.logWarning(
      'The API renewed the session with other scopes than its grant, so the connection signs in again'
    ).pipe(Effect.annotateLogs({ clientId: creds.clientId, scopes }))
    return yield* Effect.fail(TokenState.ApiSessionEnded())
  }

  const stored = yield* repo.renewConnectionApiCredentials(
    {
      userId: creds.userId,
      clientId: creds.clientId,
      apiJwt: renewed.accessToken,
      apiRefreshToken: renewed.refreshToken,
    },
    creds.apiRefreshToken
  )
  return stored ? Option.some(renewed.accessToken) : Option.none()
})

/**
 * Renews each expired API session once, however many requests find it
 * expired together, because every renewal spends one of the user's API
 * refreshes per minute. The key is the session the row held, compared by
 * value, so a newer session never gets the renewal of an older one. A success
 * stays a few seconds, for a request that read the row just before the
 * renewal stored its result. A failure is dropped, so the next request tries
 * again.
 */
export class ApiSessionRenewals extends Context.Service<ApiSessionRenewals>()(
  'ApiSessionRenewals',
  {
    make: Effect.gen(function* () {
      const cache = yield* Cache.makeWith(
        ({ creds, scopes }: StoredSession) => renew(creds, scopes),
        {
          capacity: 1000,
          timeToLive: (exit) =>
            Exit.isSuccess(exit) ? Duration.seconds(5) : Duration.zero,
        }
      )
      return { renew: (session: StoredSession) => Cache.get(cache, session) }
    }),
  }
) {
  static readonly layer = Layer.effect(this, this.make)
}

/**
 * The connection's API session, renewed when its JWT expired. It succeeds
 * with the failure when the API is down, so the tool reports it to the
 * model, and fails only when the user has to sign in again. A connection
 * signed in before it had its own API session has none, and signs in again.
 * A renewal that another write beat uses the session that write stored.
 */
const apiSession = Effect.fn('MCP.apiSession')(function* (
  connection: ConnectionKey
) {
  const session = yield* storedSession(connection)
  const { creds, scopes } = session
  if (!isJwtExpired(creds.apiJwt)) {
    const current: ApiSession = { scopes, apiJwt: Result.succeed(creds.apiJwt) }
    return current
  }

  const renewals = yield* ApiSessionRenewals
  const renewed = yield* renewals.renew(session).pipe(
    Effect.map(
      Option.map((jwt): ApiSession => ({ scopes, apiJwt: Result.succeed(jwt) }))
    ),
    Effect.catchTag('ExternalServiceError', (err) =>
      err.statusCode === 401
        ? Effect.fail(TokenState.ApiSessionEnded())
        : Effect.succeedSome<ApiSession>({ scopes, apiJwt: Result.fail(err) })
    )
  )
  if (Option.isSome(renewed)) {
    return renewed.value
  }

  const replaced = yield* storedSession(connection)
  if (isJwtExpired(replaced.creds.apiJwt)) {
    return yield* Effect.fail(TokenState.ApiSessionEnded())
  }
  const stored: ApiSession = {
    scopes: replaced.scopes,
    apiJwt: Result.succeed(replaced.creds.apiJwt),
  }
  return stored
})

/** The signed-in AI client behind one HTTP request. The endpoint guard resolves it once. */
export class Connection extends Context.Service<
  Connection,
  {
    readonly userId: string
    /** The scopes of the access token. */
    readonly scopes: ReadonlyArray<string>
    /** The scopes of the access token that its API session also carries. */
    readonly usable: ReadonlyArray<string>
    readonly features: ReadonlyArray<AuthFeature>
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

/**
 * The token decides first, so a message it does not cover gets its challenge
 * without a call to the API. A message that calls the API then needs the
 * scope in the API session too, because an older authorization of the same
 * client may hold wider scopes than the session a later one left.
 */
const admitGranted = Effect.fn('MCP.admitGranted')(function* (
  granted: BearerGrant,
  readTargets: Effect.Effect<ReadonlyArray<Target>>
) {
  const { userId, clientId, scopes, clientRedirectUris } = granted
  const features = authFeaturesOf({
    clientId,
    redirectUris: clientRedirectUris,
  })
  const targets = yield* readTargets

  const admission = (
    usable: ReadonlyArray<string>,
    apiJwt: Option.Option<ApiJwt>
  ) =>
    pipe(
      httpChallengeOf(
        Array.map(targets, (target) =>
          decide(target, TokenState.Valid({ scopes, usable }), features)
        )
      ),
      Option.match({
        onSome: (challenge) => Admission.Refused({ challenge }),
        onNone: () =>
          Admission.Admitted({
            connection: { userId, scopes, usable, features, apiJwt },
          }),
      })
    )

  const callsApi = Array.some(
    targets,
    (target) =>
      target._tag !== 'Open' &&
      decide(target, TokenState.Valid({ scopes, usable: scopes }), features)
        ._tag === 'Allow'
  )
  if (!callsApi) {
    return admission(scopes, Option.none())
  }

  return yield* apiSession({ userId, clientId }).pipe(
    Effect.map((session) =>
      admission(
        Array.filter(scopes, (scope) =>
          Array.some(session.scopes, (carried) => carried === scope)
        ),
        Option.some(session.apiJwt)
      )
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
    const { userId, scopes, usable, features, apiJwt } = connection.value
    const decision = decide(
      target,
      TokenState.Valid({ scopes, usable }),
      features
    )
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
