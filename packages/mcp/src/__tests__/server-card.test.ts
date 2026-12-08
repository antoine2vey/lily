import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import { OAuthService } from '@lily/mcp/auth/oauth-service'
import { ApiSessionRenewals } from '@lily/mcp/auth/resolve-user'
import { MiddlewareLayer } from '@lily/mcp/middleware'
import { ConfigProvider, Layer } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
import { afterAll, describe, expect, it } from 'vitest'
import registryEntry from '../../server.json' with { type: 'json' }

const SERVER_URL = 'http://localhost:3001'
const CARD_URL = `${SERVER_URL}/mcp/server-card`
const ALLOWED_ORIGIN = 'https://chatgpt.com'
const OTHER_ORIGIN = 'https://agents.example'

const { handler, dispose } = HttpRouter.toWebHandler(
  Layer.mergeAll(
    HttpRouter.add('*', '/mcp/*', HttpServerResponse.empty({ status: 200 })),
    MiddlewareLayer
  ).pipe(
    Layer.provideMerge(ApiSessionRenewals.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.mock(OAuthService)({}),
        Layer.mock(OAuthRepository)({}),
        createMockApiClient()
      )
    ),
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          MCP_SERVER_URL: SERVER_URL,
          MCP_ALLOWED_ORIGINS: `${ALLOWED_ORIGIN},https://claude.ai`,
        })
      )
    )
  ),
  { disableLogger: true }
)

afterAll(dispose)

// ext-server-card discovery.md, "CORS Requirements".
const CARD_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET',
  'access-control-allow-headers': 'Content-Type, If-None-Match',
  'access-control-expose-headers':
    'ETag, RateLimit, RateLimit-Policy, Retry-After',
}

const expectCardCors = (response: Response) => {
  for (const [name, value] of Object.entries(CARD_CORS)) {
    expect(response.headers.get(name), name).toBe(value)
  }
}

// The properties of ServerCard and Remote in the ext-server-card schema.json.
const SERVER_CARD_KEYS = [
  '$schema',
  '_meta',
  'description',
  'icons',
  'name',
  'remotes',
  'repository',
  'title',
  'version',
  'websiteUrl',
]
const REMOTE_KEYS = [
  'extensionsInfo',
  'headers',
  'supportedProtocolVersions',
  'type',
  'url',
  'variables',
]

describe('server card', () => {
  it('answers an anonymous request from any origin with the card, its media type and open CORS', async () => {
    const response = await handler(
      new Request(`${CARD_URL}?v=1`, { headers: { Origin: OTHER_ORIGIN } })
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(
      'application/mcp-server-card+json'
    )
    expectCardCors(response)
    expect(response.headers.get('access-control-allow-credentials')).toBeNull()
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('describes the registry server and its endpoint, without primitives', async () => {
    const card = await (await handler(new Request(CARD_URL))).json()

    expect(card.$schema).toBe(
      'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json'
    )
    expect(card.name).toBe(registryEntry.name)
    expect(card.version).toBe(registryEntry.version)
    expect(card.description.length).toBeLessThanOrEqual(100)
    expect(card.remotes).toEqual([
      { type: 'streamable-http', url: `${SERVER_URL}/mcp` },
    ])
    expect(card).not.toHaveProperty('tools')
    expect(SERVER_CARD_KEYS).toEqual(expect.arrayContaining(Object.keys(card)))
    expect(REMOTE_KEYS).toEqual(
      expect.arrayContaining(Object.keys(card.remotes[0]))
    )
  })

  it('answers the preflight of a conditional request', async () => {
    const response = await handler(
      new Request(CARD_URL, {
        method: 'OPTIONS',
        headers: {
          Origin: OTHER_ORIGIN,
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'if-none-match',
        },
      })
    )

    expect(response.status).toBe(204)
    expectCardCors(response)
  })

  it('answers 304 to an If-None-Match that holds its ETag, and 200 to another', async () => {
    const etag = (await handler(new Request(CARD_URL))).headers.get('etag')
    expect(etag).toMatch(/^"[^"]+"$/)

    const unchanged = await handler(
      new Request(CARD_URL, {
        headers: { 'If-None-Match': `"other", W/${etag}` },
      })
    )
    expect(unchanged.status).toBe(304)
    expect(unchanged.headers.get('etag')).toBe(etag)
    expectCardCors(unchanged)

    const changed = await handler(
      new Request(CARD_URL, { headers: { 'If-None-Match': '"other"' } })
    )
    expect(changed.status).toBe(200)
  })
})

describe('the server card exemption', () => {
  it.each([
    ['POST', '/mcp'],
    ['GET', '/mcp'],
    ['GET', '/mcp/server-card/x'],
    ['GET', '/mcp/server-cardx'],
    ['GET', '/mcp/server-card/'],
    ['POST', '/mcp/server-card'],
  ])(
    'leaves %s %s behind the bearer guard and the allowlist CORS',
    async (method, path) => {
      const anonymous = await handler(
        new Request(`${SERVER_URL}${path}`, {
          method,
          headers: { Origin: ALLOWED_ORIGIN },
        })
      )
      expect(anonymous.status).toBe(401)
      expect(anonymous.headers.get('www-authenticate')).toBe(
        `Bearer resource_metadata="${SERVER_URL}/.well-known/oauth-protected-resource"`
      )
      expect(anonymous.headers.get('access-control-allow-origin')).toBe(
        ALLOWED_ORIGIN
      )

      const foreign = await handler(
        new Request(`${SERVER_URL}${path}`, {
          method,
          headers: { Origin: OTHER_ORIGIN, Authorization: 'Bearer x' },
        })
      )
      expect(foreign.headers.get('access-control-allow-origin')).toBeNull()
    }
  )
})
