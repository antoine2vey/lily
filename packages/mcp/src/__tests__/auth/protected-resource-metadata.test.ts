import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import { OAuthRoutes } from '@lily/mcp/auth/oauth-routes'
import { OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { ConfigProvider, Layer } from 'effect'
import { HttpRouter } from 'effect/http'
import { afterAll, describe, expect, it } from 'vitest'

const SERVER_URL = 'http://localhost:3001'

const SEVEN_SCOPES = [
  'plants:read',
  'plants:write',
  'plants:delete',
  'photos:write',
  'knowledge:read',
  'account:read',
  'account:write',
]

const { handler, dispose } = HttpRouter.toWebHandler(
  OAuthRoutes.pipe(
    Layer.provideMerge(
      OAuthServiceLive.pipe(
        Layer.provide(Layer.mock(ClientMetadata)({})),
        Layer.provideMerge(Layer.mock(OAuthRepository)({}))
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

const getJson = async (url: string) => {
  const response = await handler(new Request(url))
  expect(response.status, url).toBe(200)
  expect(response.headers.get('content-type'), url).toMatch(
    /^application\/json\b/
  )
  return response.json()
}

// RFC 9728 §3.1: insert /.well-known/oauth-protected-resource between the host and the path of the resource.
const derivedMetadataUrl = (resource: string) => {
  const url = new URL(resource)
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname === '/' ? '' : url.pathname}`
}

describe('protected resource metadata', () => {
  it('declares every scope at the URL derived from the resource identifier, with the same resource', async () => {
    const metadata = await getJson(derivedMetadataUrl(`${SERVER_URL}/mcp`))
    expect(metadata).toMatchObject({
      resource: `${SERVER_URL}/mcp`,
      authorization_servers: [SERVER_URL],
      scopes_supported: SEVEN_SCOPES,
      bearer_methods_supported: ['header'],
    })
  })

  it('serves the same document at the bare path that the 401 challenge names', async () => {
    expect(
      await getJson(`${SERVER_URL}/.well-known/oauth-protected-resource`)
    ).toEqual(await getJson(derivedMetadataUrl(`${SERVER_URL}/mcp`)))
  })
})

describe('authorization server metadata', () => {
  it('declares the same seven scopes as the protected resource metadata', async () => {
    const metadata = await getJson(
      `${SERVER_URL}/.well-known/oauth-authorization-server`
    )
    expect(metadata.scopes_supported).toEqual(SEVEN_SCOPES)
  })
})

describe('api catalog', () => {
  it.each(['GET', 'HEAD'])(
    'answers %s with a permanent redirect to the catalog on withlily.app',
    async (method) => {
      const response = await handler(
        new Request(`${SERVER_URL}/.well-known/api-catalog`, { method })
      )
      expect(response.status).toBe(308)
      expect(response.headers.get('location')).toBe(
        'https://withlily.app/.well-known/api-catalog'
      )
      expect(response.headers.get('link')).toBe(
        '<https://withlily.app/.well-known/api-catalog>; rel="api-catalog"'
      )
    }
  )
})
