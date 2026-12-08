import type { ApiClient } from '@lily/mcp/api-client'
import {
  type HttpChallenge,
  protectedResourceMetadataUrl,
  targetsOf,
  wwwAuthenticate,
} from '@lily/mcp/auth/challenge'
import type { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import type { OAuthService } from '@lily/mcp/auth/oauth-service'
import {
  Admission,
  type ApiSessionRenewals,
  admit,
  Connection,
} from '@lily/mcp/auth/resolve-user'
import { McpAllowedOrigins, McpServerUrl } from '@lily/mcp/config'
import {
  makeProblemDetailsMiddleware,
  type ProblemCode,
  problemResponse,
} from '@lily/mcp/problem'
import {
  makeDiscoveryRateLimit,
  RATE_LIMIT_HEADER_NAMES,
} from '@lily/mcp/rate-limit'
import { SecurityHeadersMiddleware } from '@lily/mcp/security-headers'
import { makeServerCardMiddleware } from '@lily/mcp/server-card'
import { type Context, Effect, Layer, Option, pipe, Result } from 'effect'
import {
  FindMyWay,
  HttpMiddleware,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http'

export const MCP_PATH = '/mcp'

type GuardDeps = OAuthService | OAuthRepository | ApiClient | ApiSessionRenewals

const problemCodeOf = (challenge: HttpChallenge): ProblemCode =>
  challenge._tag === 'Challenge403'
    ? 'insufficient_scope'
    : Option.isSome(challenge.description)
      ? 'invalid_token'
      : 'unauthorized'

const challengeResponse = (serverUrl: string, challenge: HttpChallenge) =>
  pipe(
    wwwAuthenticate(challenge, protectedResourceMetadataUrl(serverUrl)),
    Result.map((header) =>
      problemResponse(serverUrl, problemCodeOf(challenge), {
        'WWW-Authenticate': header,
      })
    )
  )

type GuardedPath = 'endpoint' | 'below'

// Matches a path the way HttpRouter does. The router also serves the endpoint
// as `/MCP`, `/mcp/` and `/%6dcp`, which a string comparison lets through.
const makeGuardedPathMatcher = Effect.gen(function* () {
  const matcher = FindMyWay.make<GuardedPath>(yield* HttpRouter.RouterConfig)
  matcher.on('GET', MCP_PATH, 'endpoint')
  matcher.on('GET', `${MCP_PATH}/*`, 'below')
  return (url: string): Option.Option<GuardedPath> =>
    pipe(
      Option.fromNullishOr(matcher.find('GET', url)),
      Option.map((match) => match.handler)
    )
})

/**
 * Guards the MCP endpoint before the transport dispatches a message:
 * - a request without a valid access token gets a 401 whose challenge names
 *   the protected-resource metadata, which starts the OAuth flow;
 * - a `tools/call` or `resources/read` that the token's scopes do not cover
 *   gets a 403 whose challenge lists the scopes to ask for. Claude acts on
 *   the HTTP status only, never on a tool result;
 * - `GET /mcp` answers 200. ChatGPT probes it before `tools/call` and stops
 *   dispatching on the 405 that `McpServer.layerHttp` registers for GET.
 *
 * `auth/challenge.ts` decides. This adapts the decision to HTTP.
 */
const makeMcpEndpointMiddleware = (
  serverUrl: string,
  guardedPath: (url: string) => Option.Option<GuardedPath>,
  deps: Context.Context<GuardDeps>
) =>
  HttpMiddleware.make((app) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const path = guardedPath(request.url)

      if (Option.isNone(path)) {
        return yield* app
      }
      const isEndpoint = path.value === 'endpoint'

      // A body that is not JSON has no target. The transport answers it.
      const readTargets =
        request.method === 'POST' && isEndpoint
          ? pipe(
              Effect.option(request.json),
              Effect.map(Option.match({ onNone: () => [], onSome: targetsOf }))
            )
          : Effect.succeed([])

      const admission = yield* admit(
        request.headers.authorization,
        readTargets
      ).pipe(Effect.provide(deps))

      return yield* Admission.$match(admission, {
        Refused: ({ challenge }) =>
          Result.match(challengeResponse(serverUrl, challenge), {
            onSuccess: (response) =>
              Effect.as(
                Effect.logInfo(`mcp refused=${challenge._tag}`),
                response
              ),
            onFailure: (error) =>
              Effect.as(
                Effect.logError('MCP guard built an illegal challenge', error),
                problemResponse(serverUrl, 'server_error')
              ),
          }),
        Admitted: ({ connection }) =>
          request.method === 'GET' && isEndpoint
            ? Effect.succeed(HttpServerResponse.empty({ status: 200 }))
            : Effect.provideService(app, Connection, connection),
      })
    }).pipe(
      Effect.catchTag('SqlError', (error) =>
        Effect.as(
          Effect.logError('MCP guard could not check the access token', error),
          problemResponse(serverUrl, 'server_error')
        )
      )
    )
  )

// Separately registered global middlewares have no build order:
// Layer.mergeAll builds them concurrently.
export const MiddlewareLayer = Layer.unwrap(
  Effect.gen(function* () {
    const serverUrl = yield* McpServerUrl
    const origins = yield* McpAllowedOrigins
    const guard = makeMcpEndpointMiddleware(
      serverUrl,
      yield* makeGuardedPathMatcher,
      yield* Effect.context<GuardDeps>()
    )
    const cors = HttpMiddleware.cors({
      allowedOrigins: origins,
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'Mcp-Session-Id',
        'MCP-Protocol-Version',
      ],
      exposedHeaders: [
        'Mcp-Session-Id',
        'MCP-Protocol-Version',
        'WWW-Authenticate',
        ...RATE_LIMIT_HEADER_NAMES,
      ],
      allowedMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      maxAge: 86400,
      credentials: true,
    })
    const problemDetails = makeProblemDetailsMiddleware(serverUrl)
    const rateLimit = yield* makeDiscoveryRateLimit(serverUrl)
    const publicServerCard = makeServerCardMiddleware(
      serverUrl,
      MCP_PATH,
      rateLimit.limit
    )
    const guarded: typeof guard = (app) =>
      cors(
        SecurityHeadersMiddleware(
          problemDetails(rateLimit.limitRoutes(guard(app)))
        )
      )
    return HttpRouter.middleware((app) => publicServerCard(guarded(app)), {
      global: true,
    })
  })
)
