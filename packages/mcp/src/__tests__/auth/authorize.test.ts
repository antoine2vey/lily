import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import {
  ClientMetadata,
  ClientMetadataError,
} from '@lily/mcp/auth/client-metadata'
import {
  type OAuthClient,
  OAuthRepository,
} from '@lily/mcp/auth/oauth-repository'
import { OAuthRoutes } from '@lily/mcp/auth/oauth-routes'
import { OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { ConfigProvider, DateTime, Effect, Layer, Option } from 'effect'
import { HttpRouter } from 'effect/http'
import { afterAll, describe, expect, it } from 'vitest'

const SERVER_URL = 'http://localhost:3001'
const REDIRECT_URI = 'https://chatgpt.com/connector_platform_oauth_redirect'

const DOCUMENT_CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const DOCUMENT_REDIRECT_URI = 'https://claude.ai/api/mcp/auth_callback'

// The count the rate_limits table returns for the next cold fetch.
let documentFetches = 1

const client: OAuthClient = {
  client_id: 'web',
  client_name: 'ChatGPT',
  redirect_uris: [REDIRECT_URI],
}

const { handler, dispose } = HttpRouter.toWebHandler(
  OAuthRoutes.pipe(
    Layer.provideMerge(
      OAuthServiceLive.pipe(
        Layer.provide(
          Layer.mock(ClientMetadata)({
            resolve: (url, onColdFetch) =>
              url === DOCUMENT_CLIENT_ID
                ? Effect.succeed({
                    client_id: url,
                    redirect_uris: [DOCUMENT_REDIRECT_URI],
                  })
                : Effect.andThen(
                    onColdFetch,
                    Effect.fail(new ClientMetadataError({ reason: 'status' }))
                  ),
          })
        ),
        Layer.provideMerge(
          Layer.mock(OAuthRepository)({
            countAttempt: () =>
              Effect.succeed({
                count: documentFetches,
                windowStart: DateTime.nowUnsafe(),
              }),
            getClient: (id) =>
              Effect.succeed(
                id === client.client_id ? Option.some(client) : Option.none()
              ),
          })
        )
      )
    ),
    Layer.provideMerge(createMockApiClient()),
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({ MCP_SERVER_URL: SERVER_URL })
      )
    )
  ),
  { disableLogger: true }
)

afterAll(dispose)

const validParams = {
  client_id: client.client_id,
  redirect_uri: REDIRECT_URI,
  response_type: 'code',
  code_challenge: 'challenge-1',
  code_challenge_method: 'S256',
  state: 'state-1',
  scope: 'plants:read',
}

const authorize = (params: Record<string, string> | Array<[string, string]>) =>
  handler(
    new Request(
      `${SERVER_URL}/oauth/authorize?${new URLSearchParams(params)}`,
      {
        headers: { 'x-real-ip': '198.51.100.1' },
      }
    )
  )

const without = (key: keyof typeof validParams) =>
  Object.fromEntries(
    Object.entries(validParams).filter(([name]) => name !== key)
  )

describe('GET /oauth/authorize', () => {
  it('sends a valid request to the consent page with its parameters', async () => {
    const response = await authorize(validParams)

    expect(response.status).toBe(302)
    const location = new URL(response.headers.get('location') ?? '')
    expect(`${location.origin}${location.pathname}`).toBe(
      `${SERVER_URL}/consent`
    )
    expect(Object.fromEntries(location.searchParams)).toEqual(validParams)
  })

  it('refuses a resource that is not this server', async () => {
    const response = await authorize({
      ...validParams,
      resource: 'https://evil.example/mcp',
    })

    expect(response.status).toBe(400)
    expect(response.headers.get('location')).toBeNull()
    expect(await response.json()).toEqual({
      error: 'invalid_target',
      error_description: 'The resource is not this server',
    })
  })

  it.each([
    ['no resource', {}],
    ['the MCP endpoint', { resource: `${SERVER_URL}/mcp` }],
    [
      'the MCP endpoint with a trailing slash',
      { resource: `${SERVER_URL}/mcp/` },
    ],
    ['the bare origin', { resource: SERVER_URL }],
    ['the bare origin with a trailing slash', { resource: `${SERVER_URL}/` }],
  ])('sends a request naming %s to the consent page', async (_, resource) => {
    const response = await authorize({ ...validParams, ...resource })

    expect(response.status).toBe(302)
    const location = new URL(response.headers.get('location') ?? '')
    expect(`${location.origin}${location.pathname}`).toBe(
      `${SERVER_URL}/consent`
    )
  })

  it('sends a request that names this server twice as its resource to the consent page', async () => {
    const response = await authorize([
      ...Object.entries(validParams),
      ['resource', `${SERVER_URL}/mcp`],
      ['resource', SERVER_URL],
    ])

    expect(response.status).toBe(302)
  })

  it('refuses a request whose second resource is another server', async () => {
    const response = await authorize([
      ...Object.entries(validParams),
      ['resource', `${SERVER_URL}/mcp`],
      ['resource', 'https://evil.example/mcp'],
    ])

    expect(response.status).toBe(400)
    expect(response.headers.get('location')).toBeNull()
    expect(await response.json()).toEqual({
      error: 'invalid_target',
      error_description: 'The resource is not this server',
    })
  })

  it.each([
    ['client_id', 'missing'],
    ['redirect_uri', 'https://elsewhere.example/callback'],
    ['response_type', 'token'],
    ['code_challenge', 'challenge-2'],
    ['code_challenge_method', 'S256'],
    ['scope', 'plants:write'],
    ['state', 'state-2'],
  ])('refuses a request that sends %s twice', async (name, second) => {
    const response = await authorize([
      ...Object.entries(validParams),
      [name, second],
    ])

    expect(response.status).toBe(400)
    expect(response.headers.get('location')).toBeNull()
    expect(await response.json()).toEqual({
      error: 'invalid_request',
      error_description: `${name} was sent more than once`,
    })
  })

  it('refuses an unknown client', async () => {
    const response = await authorize({ ...validParams, client_id: 'missing' })

    expect(response.status).toBe(400)
    expect(response.headers.get('location')).toBeNull()
    expect(await response.json()).toMatchObject({ error: 'invalid_client' })
  })

  it('refuses a redirect_uri the client did not register', async () => {
    const response = await authorize({
      ...validParams,
      redirect_uri: 'https://elsewhere.example/callback',
    })

    expect(response.status).toBe(400)
    expect(response.headers.get('location')).toBeNull()
    expect(await response.json()).toMatchObject({ error: 'invalid_request' })
  })

  it.each(['token', 'id_token', 'code token'])(
    'refuses the response_type %s',
    async (responseType) => {
      const response = await authorize({
        ...validParams,
        response_type: responseType,
      })

      expect(response.status).toBe(400)
      expect(response.headers.get('location')).toBeNull()
      expect(await response.json()).toEqual({
        error: 'unsupported_response_type',
        error_description: 'Only the code response_type is supported',
      })
    }
  )

  it('refuses a request without a response_type', async () => {
    const response = await authorize(without('response_type'))

    expect(response.status).toBe(400)
    expect(response.headers.get('location')).toBeNull()
    expect(await response.json()).toEqual({
      error: 'invalid_request',
      error_description: 'Missing response_type',
    })
  })

  it('refuses a request without a code_challenge', async () => {
    const response = await authorize(without('code_challenge'))

    expect(response.status).toBe(400)
    expect(response.headers.get('location')).toBeNull()
    expect(await response.json()).toMatchObject({ error: 'invalid_request' })
  })

  it('accepts a metadata document client_id and the redirect URI its document lists', async () => {
    const params = {
      ...validParams,
      client_id: DOCUMENT_CLIENT_ID,
      redirect_uri: DOCUMENT_REDIRECT_URI,
    }
    const response = await authorize(params)

    expect(response.status).toBe(302)
    const location = new URL(response.headers.get('location') ?? '')
    expect(Object.fromEntries(location.searchParams)).toEqual(params)
  })

  it('refuses a metadata document client_id whose document cannot be read', async () => {
    const response = await authorize({
      ...validParams,
      client_id: 'https://unreachable.example/metadata.json',
    })

    expect(response.status).toBe(400)
    expect(response.headers.get('location')).toBeNull()
    expect(await response.json()).toEqual({
      error: 'invalid_client',
      error_description: 'The client metadata document could not be fetched',
    })
  })

  it('answers 429 with the RateLimit fields once an address passes 30 document fetches in the hour', async () => {
    documentFetches = 31
    const response = await authorize({
      ...validParams,
      client_id: 'https://unreachable.example/metadata.json',
    })
    documentFetches = 1

    expect(response.status).toBe(429)
    expect(response.headers.get('ratelimit-policy')).toBe(
      '"client-metadata-fetch";q=30;w=3600'
    )
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(3590)
    expect(await response.json()).toEqual({
      error: 'temporarily_unavailable',
      error_description:
        'Too many client metadata document fetches from this address, try again later',
    })
  })
})

describe('GET /.well-known/oauth-authorization-server', () => {
  it('tells Claude it may use a client metadata document, as a public client', async () => {
    const response = await handler(
      new Request(`${SERVER_URL}/.well-known/oauth-authorization-server`)
    )
    const metadata = await response.json()

    expect(metadata.client_id_metadata_document_supported).toBe(true)
    expect(metadata.token_endpoint_auth_methods_supported).toContain('none')
  })

  it('says that its authorization responses name it in iss', async () => {
    const response = await handler(
      new Request(`${SERVER_URL}/.well-known/oauth-authorization-server`)
    )
    const metadata = await response.json()

    expect(metadata.authorization_response_iss_parameter_supported).toBe(true)
  })
})
