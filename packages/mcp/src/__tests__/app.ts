import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { AppLayer } from '@lily/mcp/app'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import {
  AccessTokenExpired,
  AccessTokenNotFound,
  OAuthService,
} from '@lily/mcp/auth/oauth-service'
import { ExternalServiceError } from '@lily/shared'
import { SCOPES_SUPPORTED } from '@lily/shared/auth'
import { ConfigProvider, Effect, Layer, Option, Record } from 'effect'
import { HttpRouter } from 'effect/http'

export const SERVER_URL = 'http://localhost:3001'
export const MCP_URL = `${SERVER_URL}/mcp`

const CLAUDE = ['https://claude.ai/api/mcp/auth_callback']
const CHATGPT = ['https://chatgpt.com/connector_platform_oauth_redirect']

/** The access tokens the test store knows. Any other token is unknown. */
const CONNECTIONS = {
  'token-all': {
    userId: 'user-ok',
    scopes: SCOPES_SUPPORTED,
    clientRedirectUris: CLAUDE,
  },
  'token-read': {
    userId: 'user-ok',
    scopes: ['plants:read'],
    clientRedirectUris: CLAUDE,
  },
  'token-read-chatgpt': {
    userId: 'user-ok',
    scopes: ['plants:read'],
    clientRedirectUris: CHATGPT,
  },
  'token-knowledge': {
    userId: 'user-ok',
    scopes: ['knowledge:read'],
    clientRedirectUris: CLAUDE,
  },
  'token-knowledge-chatgpt': {
    userId: 'user-ok',
    scopes: ['knowledge:read'],
    clientRedirectUris: CHATGPT,
  },
  'token-no-session': {
    userId: 'user-no-session',
    scopes: SCOPES_SUPPORTED,
    clientRedirectUris: CLAUDE,
  },
  'token-session-ended': {
    userId: 'user-session-ended',
    scopes: SCOPES_SUPPORTED,
    clientRedirectUris: CLAUDE,
  },
  'token-api-down': {
    userId: 'user-api-down',
    scopes: SCOPES_SUPPORTED,
    clientRedirectUris: CLAUDE,
  },
  'token-refresh-raced': {
    userId: 'user-refresh-raced',
    scopes: SCOPES_SUPPORTED,
    clientRedirectUris: CLAUDE,
  },
} as const

export type TestToken = keyof typeof CONNECTIONS | 'token-expired'

const jwtExpiringIn = (seconds: number) =>
  `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds }))}.s`

const liveCredentials = (userId: string) => ({
  userId,
  apiJwt: jwtExpiringIn(3600),
  apiRefreshToken: 'live',
})

const expiredCredentials = (userId: string, apiRefreshToken: string) => ({
  userId,
  apiJwt: jwtExpiringIn(-60),
  apiRefreshToken,
})

const apiRefusal = (statusCode: number) =>
  new ExternalServiceError({
    service: 'lily-api',
    method: 'POST',
    url: 'http://api.internal/api/v1/auth/refresh',
    statusCode,
    message: `StatusCode: non 2xx status code (${statusCode} POST http://api.internal/api/v1/auth/refresh)`,
  })

/**
 * The whole server on a fetch handler, with a token store and an API that
 * live in memory. `apiCalls` names every API call a request caused.
 */
export const startApp = (allowedOrigins = '') => {
  const apiCalls: Array<string> = []
  const called = <A>(name: string, value: A) =>
    Effect.sync(() => {
      apiCalls.push(name)
      return value
    })
  const credentialReads: Record<string, number> = {}

  const store = Layer.mergeAll(
    Layer.mock(OAuthService)({
      validateBearerToken: (token) =>
        token === 'token-expired'
          ? Effect.fail(
              new AccessTokenExpired({
                error: 'invalid_token',
                error_description: 'Access token expired',
              })
            )
          : Effect.mapError(
              Effect.fromOption(
                Record.get<
                  string,
                  (typeof CONNECTIONS)[keyof typeof CONNECTIONS]
                >(CONNECTIONS, token)
              ),
              () =>
                new AccessTokenNotFound({
                  error: 'invalid_token',
                  error_description: 'Access token not found',
                })
            ),
    }),
    Layer.mock(OAuthRepository)({
      getUserApiCredentials: (userId) =>
        Effect.sync(() => {
          const reads = (credentialReads[userId] ?? 0) + 1
          credentialReads[userId] = reads
          if (userId === 'user-no-session') return Option.none()
          if (userId === 'user-session-ended') {
            return Option.some(expiredCredentials(userId, 'ended'))
          }
          if (userId === 'user-api-down') {
            return Option.some(expiredCredentials(userId, 'down'))
          }
          if (userId === 'user-refresh-raced' && reads === 1) {
            return Option.some(expiredCredentials(userId, 'rotated'))
          }
          return Option.some(liveCredentials(userId))
        }),
      upsertUserApiCredentials: () => Effect.void,
    }),
    createMockApiClient({
      listPlants: () =>
        called('listPlants', {
          items: [],
          hasMore: false,
          total: 0,
          page: 1,
          limit: 100,
        }),
      getCareTasks: called('getCareTasks', {
        overdue: [],
        today: [],
        upcoming: [],
        completedToday: 0,
        windowDays: [],
      }),
      getPlant: () => Effect.die(new Error('getPlant must not run')),
      carePlant: () => Effect.die(new Error('carePlant must not run')),
      refreshToken: (refreshToken) =>
        Effect.flatMap(called('refreshToken', refreshToken), (token) =>
          Effect.fail(apiRefusal(token === 'down' ? 503 : 401))
        ),
    })
  )

  const { handler, dispose } = HttpRouter.toWebHandler(
    AppLayer.pipe(
      Layer.provideMerge(store),
      Layer.provideMerge(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            MCP_SERVER_URL: SERVER_URL,
            MCP_ALLOWED_ORIGINS: allowedOrigins,
          })
        )
      )
    ),
    { disableLogger: true }
  )

  const post = (
    token: string | null,
    body: unknown,
    headers: Record<string, string> = {}
  ) =>
    handler(
      new Request(MCP_URL, {
        method: 'POST',
        headers: {
          ...(token === null ? {} : { authorization: `Bearer ${token}` }),
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...headers,
        },
        body: JSON.stringify(body),
      })
    )

  /** Opens an MCP session and returns the headers every later message sends. */
  const openSession = async (
    token: TestToken,
    protocolVersion = '2025-06-18'
  ) => {
    const response = await post(token, {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion,
        capabilities: {},
        clientInfo: { name: 'guard-test', version: '1.0.0' },
      },
    })
    return {
      'mcp-session-id': response.headers.get('mcp-session-id') ?? '',
      'mcp-protocol-version': protocolVersion,
    }
  }

  return { handler, dispose, post, openSession, apiCalls }
}
