import { McpAllowedOrigins, McpServerUrl } from '@lily/mcp/config'
import { makeProblemDetailsMiddleware } from '@lily/mcp/problem'
import {
  makeDiscoveryRateLimit,
  RATE_LIMIT_HEADER_NAMES,
} from '@lily/mcp/rate-limit'
import { SecurityHeadersMiddleware } from '@lily/mcp/security-headers'
import { makeServerCardMiddleware } from '@lily/mcp/server-card'
import { Effect, String as EffectString, Layer, pipe } from 'effect'
import {
  HttpMiddleware,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http'

export const MCP_PATH = '/mcp'

/**
 * Guards the MCP endpoint before routing:
 * - every non-preflight request needs a bearer token, else 401 pointing at
 *   the protected-resource metadata (starts the OAuth flow);
 * - `GET /mcp` answers 200. ChatGPT probes it before `tools/call` and stops
 *   dispatching on the 405 that `McpServer.layerHttp` registers for GET.
 */
const makeMcpEndpointMiddleware = (resourceMetadataUrl: string) =>
  HttpMiddleware.make((app) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest

      if (
        !pipe(request.url, EffectString.startsWith(MCP_PATH)) ||
        request.method === 'OPTIONS'
      ) {
        return yield* app
      }

      const authHeader = request.headers.authorization
      if (
        !authHeader ||
        !pipe(authHeader, EffectString.startsWith('Bearer '))
      ) {
        return HttpServerResponse.empty({
          status: 401,
          headers: {
            'WWW-Authenticate': `Bearer resource_metadata="${resourceMetadataUrl}"`,
          },
        })
      }

      if (request.method === 'GET' && request.url === MCP_PATH) {
        return HttpServerResponse.empty({ status: 200 })
      }

      return yield* app
    })
  )

// Separately registered global middlewares have no build order:
// Layer.mergeAll builds them concurrently.
export const MiddlewareLayer = Layer.unwrap(
  Effect.gen(function* () {
    const serverUrl = yield* McpServerUrl
    const origins = yield* McpAllowedOrigins
    const guard = makeMcpEndpointMiddleware(
      `${serverUrl}/.well-known/oauth-protected-resource`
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
