import {
  CLIENT_METADATA_REFUSALS,
  ClientMetadata,
  ClientMetadataError,
  ClientMetadataUrl,
  namesMetadataDocument,
} from '@lily/mcp/auth/client-metadata'
import {
  type AuthorizationCode,
  type OAuthClient,
  OAuthRepository,
} from '@lily/mcp/auth/oauth-repository'
import {
  databaseRateLimitOutcome,
  RATE_LIMIT_POLICIES,
  rateLimitKey,
} from '@lily/mcp/rate-limit'
import {
  Array,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Match,
  Option,
  pipe,
  Schema,
} from 'effect'
import type { HttpServerRequest } from 'effect/http'
import type { SqlError } from 'effect/sql/SqlError'

const ACCESS_TOKEN_LIFETIME = Duration.hours(1)
const REFRESH_TOKEN_LIFETIME = Duration.days(365)
const AUTH_CODE_LIFETIME = Duration.minutes(10)

export interface IOAuthService {
  /**
   * A registered client from the database, or, for an https client_id, the
   * client its metadata document describes. A document that cannot be read
   * or is not valid fails with invalid_client. A fetch the cache does not
   * answer counts against the requester's address, and past the quota fails
   * with TooManyDocumentFetches before any fetch.
   */
  readonly getClient: (
    clientId: string,
    requester: HttpServerRequest.HttpServerRequest
  ) => Effect.Effect<
    Option.Option<OAuthClient>,
    OAuthError | TooManyDocumentFetches | SqlError
  >

  readonly registerClient: (params: {
    readonly redirect_uris: readonly string[]
    readonly client_name?: string
    readonly client_uri?: string
    readonly logo_uri?: string
    readonly scope?: string
    readonly grant_types?: readonly string[]
    readonly response_types?: readonly string[]
    readonly token_endpoint_auth_method?: string
  }) => Effect.Effect<OAuthClient, SqlError>

  /** Create an authorization code for a user after consent */
  readonly createAuthorizationCode: (params: {
    readonly clientId: string
    readonly userId: string
    readonly redirectUri: string
    readonly codeChallenge: string
    readonly scopes: readonly string[]
    readonly state?: string
    readonly resource?: string
  }) => Effect.Effect<string, SqlError>

  /** Exchange an authorization code for access + refresh tokens */
  readonly exchangeAuthorizationCode: (params: {
    readonly code: string
    readonly clientId: string
    readonly codeVerifier: string
  }) => Effect.Effect<
    {
      readonly access_token: string
      readonly token_type: 'Bearer'
      readonly expires_in: number
      readonly scope: string
      readonly refresh_token: string
    },
    OAuthError | SqlError
  >

  /** Exchange a refresh token for a new access token */
  readonly refreshAccessToken: (params: {
    readonly refreshToken: string
    readonly clientId: string
  }) => Effect.Effect<
    {
      readonly access_token: string
      readonly token_type: 'Bearer'
      readonly expires_in: number
      readonly scope: string
      readonly refresh_token: string
      /** Internal — not part of the OAuth wire format. */
      readonly _userId: string
    },
    OAuthError | SqlError
  >

  readonly revokeToken: (params: {
    readonly token: string
    readonly token_type_hint?: 'access_token' | 'refresh_token'
  }) => Effect.Effect<void, SqlError>

  /** Validate a bearer token. Returns its user and client, its scopes and the redirect URIs of its client. */
  readonly validateBearerToken: (token: string) => Effect.Effect<
    {
      readonly userId: string
      readonly clientId: string
      readonly scopes: readonly string[]
      readonly clientRedirectUris: readonly string[]
    },
    AccessTokenNotFound | AccessTokenExpired | SqlError
  >
}

export class OAuthError extends Schema.TaggedError<
  OAuthError,
  { readonly brand: unique symbol }
>()('OAuthError', {
  error: Schema.String,
  error_description: Schema.String,
}) {}

export const TOO_MANY_DOCUMENT_FETCHES =
  'Too many client metadata document fetches from this address, try again later'

export class TooManyDocumentFetches extends Schema.TaggedError<
  TooManyDocumentFetches,
  { readonly brand: unique symbol }
>()('TooManyDocumentFetches', {
  headers: Schema.Record(Schema.String, Schema.String),
}) {}

export class AccessTokenNotFound extends Schema.TaggedError<
  AccessTokenNotFound,
  { readonly brand: unique symbol }
>()('AccessTokenNotFound', {
  error: Schema.String,
  error_description: Schema.String,
}) {}

export class AccessTokenExpired extends Schema.TaggedError<
  AccessTokenExpired,
  { readonly brand: unique symbol }
>()('AccessTokenExpired', {
  error: Schema.String,
  error_description: Schema.String,
}) {}

export class OAuthService extends Context.Service<
  OAuthService,
  IOAuthService
>()('OAuthService') {}

const generateToken = () => crypto.randomUUID()

/**
 * Verify PKCE S256 code challenge against code verifier.
 * challenge = BASE64URL(SHA256(verifier))
 */
const verifyPkceS256 = (
  codeVerifier: string,
  codeChallenge: string
): Effect.Effect<boolean> =>
  Effect.promise(async () => {
    const encoder = new TextEncoder()
    const data = encoder.encode(codeVerifier)
    const digest = await crypto.subtle.digest('SHA-256', data)
    const base64 = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
    return base64 === codeChallenge
  })

export const OAuthServiceLive = Layer.effect(
  OAuthService,
  Effect.gen(function* () {
    const repo = yield* OAuthRepository
    const clientMetadata = yield* ClientMetadata

    const countDocumentFetch = (
      requester: HttpServerRequest.HttpServerRequest
    ) =>
      Effect.gen(function* () {
        const policy = RATE_LIMIT_POLICIES.documentFetch
        const attempt = yield* repo.countAttempt(
          rateLimitKey(policy, requester),
          policy.windowSeconds
        )
        const { exceeded, headers } = databaseRateLimitOutcome(
          policy,
          attempt,
          yield* DateTime.now
        )
        if (exceeded) {
          return yield* new TooManyDocumentFetches({ headers })
        }
      })

    const getDocumentClient = (
      clientId: string,
      requester: HttpServerRequest.HttpServerRequest
    ) =>
      Schema.decodeEffect(ClientMetadataUrl)(clientId).pipe(
        Effect.mapError(() => new ClientMetadataError({ reason: 'url' })),
        Effect.flatMap((url) =>
          clientMetadata.resolve(url, countDocumentFetch(requester))
        ),
        Effect.map((document) =>
          Option.some<OAuthClient>({
            client_id: document.client_id,
            redirect_uris: document.redirect_uris,
          })
        ),
        Effect.catchTag('ClientMetadataError', ({ reason }) =>
          Effect.logWarning('Refused a client metadata document', {
            reason,
            host: new URL(clientId).host,
          }).pipe(
            Effect.andThen(
              Effect.fail(
                new OAuthError({
                  error: 'invalid_client',
                  error_description: CLIENT_METADATA_REFUSALS[reason],
                })
              )
            )
          )
        )
      )

    return {
      getClient: (clientId, requester) =>
        namesMetadataDocument(clientId)
          ? getDocumentClient(clientId, requester)
          : repo.getClient(clientId),

      registerClient: (params) => repo.registerClient(params),

      createAuthorizationCode: Effect.fn(
        'OAuthService.createAuthorizationCode'
      )(function* (params: {
        readonly clientId: string
        readonly userId: string
        readonly redirectUri: string
        readonly codeChallenge: string
        readonly scopes: readonly string[]
        readonly state?: string
        readonly resource?: string
      }) {
        const code = generateToken()
        const expiresAt = DateTime.toDateUtc(
          DateTime.addDuration(DateTime.nowUnsafe(), AUTH_CODE_LIFETIME)
        )

        if (Schema.is(ClientMetadataUrl)(params.clientId)) {
          yield* repo.saveMetadataDocumentClient(params.clientId)
        }
        yield* repo.saveAuthorizationCode({
          authorizationCode: code,
          clientId: params.clientId,
          userId: params.userId,
          redirectUri: params.redirectUri,
          codeChallenge: params.codeChallenge,
          scopes: params.scopes,
          expiresAt,
          ...(params.state != null ? { state: params.state } : {}),
          ...(params.resource != null ? { resource: params.resource } : {}),
        })

        return code
      }),

      exchangeAuthorizationCode: Effect.fn(
        'OAuthService.exchangeAuthorizationCode'
      )(function* (params: {
        readonly code: string
        readonly clientId: string
        readonly codeVerifier: string
      }) {
        const maybeCode = yield* repo.consumeAuthorizationCode(params.code)
        const authCode: AuthorizationCode = yield* Effect.fromOption(
          maybeCode,
          () =>
            new OAuthError({
              error: 'invalid_grant',
              error_description: 'Authorization code not found or already used',
            })
        )

        const nowMs = DateTime.toEpochMillis(DateTime.nowUnsafe())
        const codeExpiresAtMs = DateTime.toEpochMillis(
          DateTime.makeUnsafe(authCode.expiresAt)
        )
        if (codeExpiresAtMs < nowMs) {
          return yield* new OAuthError({
            error: 'invalid_grant',
            error_description: 'Authorization code expired',
          })
        }

        if (authCode.clientId !== params.clientId) {
          return yield* new OAuthError({
            error: 'invalid_grant',
            error_description: 'Client mismatch',
          })
        }

        const pkceValid = yield* verifyPkceS256(
          params.codeVerifier,
          authCode.codeChallenge
        )
        if (!pkceValid) {
          return yield* new OAuthError({
            error: 'invalid_grant',
            error_description: 'PKCE verification failed',
          })
        }

        const accessTokenValue = generateToken()
        const refreshTokenValue = generateToken()
        const now = DateTime.nowUnsafe()

        const accessExpiresAt = DateTime.toDateUtc(
          DateTime.addDuration(now, ACCESS_TOKEN_LIFETIME)
        )
        const refreshExpiresAt = DateTime.toDateUtc(
          DateTime.addDuration(now, REFRESH_TOKEN_LIFETIME)
        )

        yield* Effect.all(
          [
            repo.saveAccessToken({
              token: accessTokenValue,
              clientId: authCode.clientId,
              userId: authCode.userId,
              scopes: authCode.scopes,
              expiresAt: accessExpiresAt,
              ...(authCode.resource != null
                ? { resource: authCode.resource }
                : {}),
            }),
            repo.saveRefreshToken({
              token: refreshTokenValue,
              clientId: authCode.clientId,
              userId: authCode.userId,
              scopes: authCode.scopes,
              expiresAt: refreshExpiresAt,
              ...(authCode.resource != null
                ? { resource: authCode.resource }
                : {}),
            }),
          ],
          { concurrency: 'unbounded' }
        )

        return {
          access_token: accessTokenValue,
          token_type: 'Bearer' as const,
          expires_in: Duration.toSeconds(ACCESS_TOKEN_LIFETIME),
          scope: Array.join(authCode.scopes, ' '),
          refresh_token: refreshTokenValue,
        }
      }),

      refreshAccessToken: Effect.fn('OAuthService.refreshAccessToken')(
        function* (params: {
          readonly refreshToken: string
          readonly clientId: string
        }) {
          const maybeToken = yield* repo.consumeRefreshToken(
            params.refreshToken
          )
          const refreshToken = yield* Effect.fromOption(
            maybeToken,
            () =>
              new OAuthError({
                error: 'invalid_grant',
                error_description: 'Refresh token not found',
              })
          )

          const refreshNowMs = DateTime.toEpochMillis(DateTime.nowUnsafe())
          const expiresAtMs = DateTime.toEpochMillis(
            DateTime.makeUnsafe(refreshToken.expiresAt)
          )
          if (expiresAtMs < refreshNowMs) {
            return yield* new OAuthError({
              error: 'invalid_grant',
              error_description: 'Refresh token expired',
            })
          }

          if (refreshToken.clientId !== params.clientId) {
            return yield* new OAuthError({
              error: 'invalid_grant',
              error_description: 'Client mismatch',
            })
          }

          const accessTokenValue = generateToken()
          const newRefreshTokenValue = generateToken()
          const now = DateTime.nowUnsafe()

          const accessExpiresAt = DateTime.toDateUtc(
            DateTime.addDuration(now, ACCESS_TOKEN_LIFETIME)
          )
          const newRefreshExpiresAt = DateTime.toDateUtc(
            DateTime.addDuration(now, REFRESH_TOKEN_LIFETIME)
          )

          yield* Effect.all(
            [
              repo.saveAccessToken({
                token: accessTokenValue,
                clientId: refreshToken.clientId,
                userId: refreshToken.userId,
                scopes: refreshToken.scopes,
                expiresAt: accessExpiresAt,
                ...(refreshToken.resource != null
                  ? { resource: refreshToken.resource }
                  : {}),
              }),
              repo.saveRefreshToken({
                token: newRefreshTokenValue,
                clientId: refreshToken.clientId,
                userId: refreshToken.userId,
                scopes: refreshToken.scopes,
                expiresAt: newRefreshExpiresAt,
                ...(refreshToken.resource != null
                  ? { resource: refreshToken.resource }
                  : {}),
              }),
            ],
            { concurrency: 'unbounded' }
          )

          return {
            access_token: accessTokenValue,
            token_type: 'Bearer' as const,
            expires_in: Duration.toSeconds(ACCESS_TOKEN_LIFETIME),
            scope: Array.join(refreshToken.scopes, ' '),
            refresh_token: newRefreshTokenValue,
            _userId: refreshToken.userId,
          }
        }
      ),

      revokeToken: (params) =>
        pipe(
          // RFC 7009: succeed silently even if token not found.
          Match.value(params.token_type_hint),
          Match.when('refresh_token', () =>
            repo.revokeRefreshToken(params.token)
          ),
          Match.when('access_token', () =>
            repo.revokeAccessToken(params.token)
          ),
          Match.orElse(() =>
            Effect.all(
              [
                repo.revokeAccessToken(params.token),
                repo.revokeRefreshToken(params.token),
              ],
              { concurrency: 'unbounded' }
            ).pipe(Effect.asVoid)
          ),
          Effect.withSpan('OAuthService.revokeToken')
        ),

      validateBearerToken: Effect.fn('OAuthService.validateBearerToken')(
        function* (token: string) {
          const maybeToken = yield* repo.getAccessToken(token)
          const accessToken = yield* Effect.fromOption(
            maybeToken,
            () =>
              new AccessTokenNotFound({
                error: 'invalid_token',
                error_description: 'Access token not found',
              })
          )

          const validateNowMs = DateTime.toEpochMillis(DateTime.nowUnsafe())
          const tokenExpiresAtMs = DateTime.toEpochMillis(
            DateTime.makeUnsafe(accessToken.expiresAt)
          )
          if (tokenExpiresAtMs < validateNowMs) {
            yield* repo.revokeAccessToken(token)
            return yield* new AccessTokenExpired({
              error: 'invalid_token',
              error_description: 'Access token expired',
            })
          }

          return {
            userId: accessToken.userId,
            clientId: accessToken.clientId,
            scopes: accessToken.scopes,
            clientRedirectUris: accessToken.clientRedirectUris,
          }
        }
      ),
    }
  })
)
