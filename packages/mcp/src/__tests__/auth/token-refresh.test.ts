import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { signApiJwt } from '@lily/mcp/__tests__/mocks/api-jwt'
import { createInMemoryOAuthRepository } from '@lily/mcp/__tests__/mocks/oauth-repository'
import type { IApiClient } from '@lily/mcp/api-client'
import { AppLayer } from '@lily/mcp/app'
import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
import { OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { ApiSessionRenewals } from '@lily/mcp/auth/resolve-user'
import { ExternalServiceError } from '@lily/shared'
import { Array, ConfigProvider, Effect, Layer, Option } from 'effect'
import { HttpRouter } from 'effect/http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SERVER_URL = 'http://localhost:3001'
const READ = ['plants:read']
const PHONE = { userId: 'user-1', clientId: 'client-phone' }
const LAPTOP = { userId: 'user-1', clientId: 'client-laptop' }

const tooManyRequests = new ExternalServiceError({
  service: 'lily-api',
  method: 'POST',
  url: 'http://api.internal/api/v1/auth/refresh',
  statusCode: 429,
  message:
    'StatusCode: non 2xx status code (429 POST http://api.internal/api/v1/auth/refresh)',
})

type Refresh = IApiClient['refreshToken']

/**
 * The OAuth routes and the MCP endpoint with the real OAuth service, its
 * store in memory and an API whose session renewal each test sets.
 */
const startServer = () => {
  const store = createInMemoryOAuthRepository()
  const refreshCalls: string[] = []
  let refresh: Refresh = () =>
    Effect.die(new Error('refreshToken must not run'))

  const { handler, dispose } = HttpRouter.toWebHandler(
    AppLayer.pipe(
      Layer.provideMerge(ApiSessionRenewals.layer),
      Layer.provideMerge(
        OAuthServiceLive.pipe(
          Layer.provide(Layer.mock(ClientMetadata)({})),
          Layer.provideMerge(store.layer)
        )
      ),
      Layer.provideMerge(
        createMockApiClient({
          refreshToken: (token) =>
            Effect.suspend(() => {
              refreshCalls.push(token)
              return refresh(token)
            }),
        })
      ),
      Layer.provideMerge(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            MCP_SERVER_URL: SERVER_URL,
            MCP_ALLOWED_ORIGINS: '',
          })
        )
      )
    ),
    { disableLogger: true }
  )

  const postForm = (
    path: string,
    fields: Record<string, string> | Array<[string, string]>
  ) =>
    handler(
      new Request(`${SERVER_URL}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
      })
    )

  const grantRefresh = (refreshToken: string, clientId: string) =>
    postForm('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
    })

  const mcp = (
    accessToken: string,
    body: unknown,
    headers: Record<string, string> = {}
  ) =>
    handler(
      new Request(`${SERVER_URL}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...headers,
        },
        body: JSON.stringify(body),
      })
    )

  const openSession = async (accessToken: string) => {
    const opened = await mcp(accessToken, {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'refresh-test', version: '1.0.0' },
      },
    })
    return {
      'mcp-session-id': opened.headers.get('mcp-session-id') ?? '',
      'mcp-protocol-version': '2025-06-18',
    }
  }

  const callListPlants = (
    accessToken: string,
    session: Record<string, string>
  ) =>
    mcp(
      accessToken,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'list_plants', arguments: {} },
      },
      session
    )

  const listPlants = async (accessToken: string) =>
    callListPlants(accessToken, await openSession(accessToken))

  const revoke = (token: string, tokenTypeHint?: string) =>
    postForm('/oauth/revoke', {
      token,
      ...(tokenTypeHint === undefined
        ? {}
        : { token_type_hint: tokenTypeHint }),
    })

  /** A signed-in connection whose API JWT expired, with its MCP refresh token. */
  const connect = async (
    connection: typeof PHONE,
    refreshToken: string,
    apiRefreshToken: string
  ) => {
    store.getState().refreshTokens.push({
      token: refreshToken,
      ...connection,
      scopes: READ,
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    store.storeSession({
      ...connection,
      apiJwt: await signApiJwt({ scopes: READ, expiresIn: -60 }),
      apiRefreshToken,
    })
  }

  const sessionOf = (connection: typeof PHONE) =>
    Array.findFirst(
      store.getState().apiCredentials,
      (c) =>
        c.userId === connection.userId && c.clientId === connection.clientId
    )

  return {
    dispose,
    postForm,
    grantRefresh,
    openSession,
    callListPlants,
    listPlants,
    revoke,
    connect,
    sessionOf,
    refreshCalls,
    renewWith: (next: Refresh) => {
      refresh = next
    },
  }
}

describe('POST /oauth/token with grant_type=refresh_token', () => {
  let server: ReturnType<typeof startServer>

  beforeEach(async () => {
    server = startServer()
    await server.connect(PHONE, 'mcp-refresh-phone', 'api-refresh-phone')
    await server.connect(LAPTOP, 'mcp-refresh-laptop', 'api-refresh-laptop')
  })

  afterEach(() => server.dispose())

  it.each([
    ['answers 429', () => Effect.fail(tooManyRequests)],
    ['hits a bug', () => Effect.die(new Error('the API client crashed'))],
  ] as const)(
    'issues new tokens without calling the API, even when the API %s',
    async (_, refresh) => {
      server.renewWith(refresh)

      const response = await server.grantRefresh(
        'mcp-refresh-phone',
        PHONE.clientId
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        access_token: expect.any(String),
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'plants:read',
        refresh_token: expect.any(String),
      })
      expect(server.refreshCalls).toEqual([])
    }
  )

  it("renews the API session of the token's own connection on the next tool call", async () => {
    server.renewWith((token) =>
      Effect.promise(() => signApiJwt({ scopes: READ })).pipe(
        Effect.map((accessToken) => ({
          accessToken,
          refreshToken: `${token}-next`,
          expiresIn: 900,
        }))
      )
    )
    const granted = await (
      await server.grantRefresh('mcp-refresh-phone', PHONE.clientId)
    ).json()

    const response = await server.listPlants(granted.access_token)

    expect(response.status).toBe(200)
    expect((await response.json()).result.isError).toBeUndefined()
    expect(server.refreshCalls).toEqual(['api-refresh-phone'])
    expect(
      Option.map(server.sessionOf(PHONE), (s) => s.apiRefreshToken)
    ).toEqual(Option.some('api-refresh-phone-next'))
    expect(
      Option.map(server.sessionOf(LAPTOP), (s) => s.apiRefreshToken)
    ).toEqual(Option.some('api-refresh-laptop'))
  })

  it('reports an API that refuses the renewal with 429 in the tool result and keeps the session', async () => {
    server.renewWith(() => Effect.fail(tooManyRequests))
    const granted = await (
      await server.grantRefresh('mcp-refresh-phone', PHONE.clientId)
    ).json()

    const response = await server.listPlants(granted.access_token)

    expect(response.status).toBe(200)
    expect((await response.json()).result).toEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text: 'Too many requests. Try again in a minute.',
        },
      ],
    })
    expect(
      Option.map(server.sessionOf(PHONE), (s) => s.apiRefreshToken)
    ).toEqual(Option.some('api-refresh-phone'))
  })
})

describe('POST /oauth/revoke', () => {
  let server: ReturnType<typeof startServer>

  /** The tokens the refresh grant issues for a connected client. */
  const signIn = async (
    seedRefreshToken: string,
    connection: typeof PHONE
  ): Promise<{ access_token: string; refresh_token: string }> =>
    (await server.grantRefresh(seedRefreshToken, connection.clientId)).json()

  beforeEach(async () => {
    server = startServer()
    server.renewWith((token) =>
      Effect.promise(() => signApiJwt({ scopes: READ })).pipe(
        Effect.map((accessToken) => ({
          accessToken,
          refreshToken: `${token}-next`,
          expiresIn: 900,
        }))
      )
    )
    await server.connect(PHONE, 'mcp-refresh-phone', 'api-refresh-phone')
    await server.connect(LAPTOP, 'mcp-refresh-laptop', 'api-refresh-laptop')
  })

  afterEach(() => server.dispose())

  it('ends the access token of the connection whose refresh token it revokes', async () => {
    const phone = await signIn('mcp-refresh-phone', PHONE)
    const session = await server.openSession(phone.access_token)

    const revoked = await server.revoke(phone.refresh_token, 'refresh_token')

    expect(revoked.status).toBe(200)
    const response = await server.callListPlants(phone.access_token, session)
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toContain(
      'error="invalid_token"'
    )
    const refreshed = await server.grantRefresh(
      phone.refresh_token,
      PHONE.clientId
    )
    expect(refreshed.status).toBe(400)
    expect((await refreshed.json()).error).toBe('invalid_grant')
  })

  it('ends the connection when the revoked refresh token was already rotated', async () => {
    const phone = await signIn('mcp-refresh-phone', PHONE)
    const rotated = await signIn(phone.refresh_token, PHONE)

    const revoked = await server.revoke(phone.refresh_token, 'refresh_token')

    expect(revoked.status).toBe(200)
    expect((await server.listPlants(phone.access_token)).status).toBe(401)
    expect((await server.listPlants(rotated.access_token)).status).toBe(401)
    expect(
      (await server.grantRefresh(rotated.refresh_token, PHONE.clientId)).status
    ).toBe(400)
  })

  it('keeps the access token of another client of the same user', async () => {
    const phone = await signIn('mcp-refresh-phone', PHONE)
    const laptop = await signIn('mcp-refresh-laptop', LAPTOP)

    await server.revoke(phone.refresh_token, 'refresh_token')

    const response = await server.listPlants(laptop.access_token)
    expect(response.status).toBe(200)
    expect((await response.json()).result.isError).toBeUndefined()
  })

  it('revokes an access token sent with token_type_hint=refresh_token', async () => {
    const phone = await signIn('mcp-refresh-phone', PHONE)

    const revoked = await server.revoke(phone.access_token, 'refresh_token')

    expect(revoked.status).toBe(200)
    expect((await server.listPlants(phone.access_token)).status).toBe(401)
  })

  it('revokes a refresh token sent with token_type_hint=access_token', async () => {
    const phone = await signIn('mcp-refresh-phone', PHONE)

    await server.revoke(phone.refresh_token, 'access_token')

    expect(
      (await server.grantRefresh(phone.refresh_token, PHONE.clientId)).status
    ).toBe(400)
    expect((await server.listPlants(phone.access_token)).status).toBe(401)
  })
})

describe('an OAuth form that sends a parameter twice', () => {
  let server: ReturnType<typeof startServer>

  beforeEach(async () => {
    server = startServer()
    await server.connect(PHONE, 'mcp-refresh-phone', 'api-refresh-phone')
  })

  afterEach(() => server.dispose())

  const refresh: Array<[string, string]> = [
    ['grant_type', 'refresh_token'],
    ['refresh_token', 'mcp-refresh-phone'],
    ['client_id', PHONE.clientId],
  ]

  const exchange: Array<[string, string]> = [
    ['grant_type', 'authorization_code'],
    ['code', 'code-1'],
    ['code_verifier', 'verifier-1'],
    ['client_id', PHONE.clientId],
  ]

  it.each([
    ['grant_type', refresh, 'authorization_code'],
    ['refresh_token', refresh, 'mcp-refresh-laptop'],
    ['client_id', refresh, LAPTOP.clientId],
    ['code', exchange, 'code-2'],
    ['code_verifier', exchange, 'verifier-2'],
  ])(
    'refuses POST /oauth/token with %s twice and keeps the refresh token',
    async (name, fields, second) => {
      const response = await server.postForm('/oauth/token', [
        ...fields,
        [name, second],
      ])

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'invalid_request',
        error_description: `${name} was sent more than once`,
      })
      expect(
        (await server.grantRefresh('mcp-refresh-phone', PHONE.clientId)).status
      ).toBe(200)
    }
  )

  it('refuses POST /oauth/revoke with token twice and revokes neither', async () => {
    const response = await server.postForm('/oauth/revoke', [
      ['token', 'mcp-refresh-phone'],
      ['token', 'mcp-refresh-laptop'],
    ])

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: 'invalid_request',
      error_description: 'token was sent more than once',
    })
    expect(
      (await server.grantRefresh('mcp-refresh-phone', PHONE.clientId)).status
    ).toBe(200)
  })
})
