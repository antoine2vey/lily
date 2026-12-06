import { RATE_LIMIT_HEADER_NAMES } from '@lily/mcp/rate-limit'
import { SecurityHeadersMiddleware } from '@lily/mcp/security-headers'
import { Array, Effect, Hash, pipe, String } from 'effect'
import {
  HttpMiddleware,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http'
import registryEntry from '../server.json' with { type: 'json' }

const SERVER_CARD_SCHEMA =
  'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json'

const SERVER_CARD_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET',
  'Access-Control-Allow-Headers': 'Content-Type, If-None-Match',
  'Access-Control-Expose-Headers': Array.join(
    ['ETag', ...RATE_LIMIT_HEADER_NAMES],
    ', '
  ),
} as const

export const serverCard = (endpointUrl: string) => ({
  ...registryEntry,
  $schema: SERVER_CARD_SCHEMA,
  remotes: Array.map(registryEntry.remotes, (remote) => ({
    ...remote,
    url: endpointUrl,
  })),
})

// RFC 9110 §13.1.2: If-None-Match compares weakly and accepts a list or `*`.
const matchesEtag = (ifNoneMatch: string | undefined, etag: string) =>
  ifNoneMatch !== undefined &&
  pipe(
    String.split(ifNoneMatch, ','),
    Array.map(String.trim),
    Array.some((tag) => tag === '*' || tag === etag || tag === `W/${etag}`)
  )

export const makeServerCardMiddleware = (
  serverUrl: string,
  mcpPath: string,
  rateLimit: <E, R>(
    app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
  ) => Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    E,
    R | HttpServerRequest.HttpServerRequest
  >
) => {
  const cardPath = `${mcpPath}/server-card`
  const body = JSON.stringify(serverCard(`${serverUrl}${mcpPath}`))
  const headers = {
    ...SERVER_CARD_CORS,
    'Cache-Control': 'public, max-age=3600',
    ETag: `"${(Hash.string(body) >>> 0).toString(36)}"`,
  }

  return HttpMiddleware.make((app) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      if (Array.headNonEmpty(String.split(request.url, '?')) !== cardPath) {
        return yield* app
      }
      if (request.method === 'OPTIONS') {
        return HttpServerResponse.empty({
          status: 204,
          headers: SERVER_CARD_CORS,
        })
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return yield* app
      }
      const card = matchesEtag(request.headers['if-none-match'], headers.ETag)
        ? HttpServerResponse.empty({ status: 304, headers })
        : HttpServerResponse.text(body, {
            contentType: 'application/mcp-server-card+json',
            headers,
          })
      return yield* rateLimit(Effect.succeed(card)).pipe(
        Effect.map(HttpServerResponse.setHeaders(SERVER_CARD_CORS))
      )
    }).pipe(SecurityHeadersMiddleware)
  )
}
