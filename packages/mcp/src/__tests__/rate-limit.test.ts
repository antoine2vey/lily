import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import { OAuthRoutes } from '@lily/mcp/auth/oauth-routes'
import { OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { ApiSessionRenewals } from '@lily/mcp/auth/resolve-user'
import { MiddlewareLayer } from '@lily/mcp/middleware'
import { OpenApiRoute } from '@lily/mcp/openapi'
import { Clock, ConfigProvider, Effect, Layer, Logger } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
import { TestClock } from 'effect/testing'
import { afterAll, describe, expect, it } from 'vitest'

const SERVER_URL = 'http://localhost:3001'
const clock = Effect.runSync(Effect.scoped(TestClock.make()))
const warnings: Array<unknown> = []
const advance = (seconds: number) =>
  Effect.runPromise(clock.adjust(`${seconds} seconds`))

const { handler, dispose } = HttpRouter.toWebHandler(
  Layer.mergeAll(
    OAuthRoutes,
    OpenApiRoute,
    HttpRouter.add('GET', '/health', HttpServerResponse.empty()),
    MiddlewareLayer
  ).pipe(
    Layer.provideMerge(ApiSessionRenewals.layer),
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
    ),
    Layer.provideMerge(Layer.succeed(Clock.Clock, clock)),
    Layer.provideMerge(
      Logger.layer([
        Logger.make(({ logLevel, message }) => {
          if (logLevel === 'Warn') warnings.push(message)
        }),
      ])
    )
  ),
  { disableLogger: true }
)

afterAll(dispose)

const get = (path: string, address: string) =>
  handler(
    new Request(`${SERVER_URL}${path}`, { headers: { 'x-real-ip': address } })
  )

const POLICY = '"discovery";q=120;w=60'

describe('the discovery rate limit', () => {
  it('reports the policy and what is left of it on every discovery document', async () => {
    const first = await get('/openapi.json', '198.51.100.1')
    expect(first.status).toBe(200)
    expect(first.headers.get('ratelimit-policy')).toBe(POLICY)
    expect(first.headers.get('ratelimit')).toBe('"discovery";a=119;w=60')

    await advance(15)
    for (const path of [
      '/mcp/server-card',
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-authorization-server',
      '/.well-known/mcp.json',
    ]) {
      const response = await get(path, '198.51.100.1')
      expect(response.status, path).toBe(200)
      expect(response.headers.get('ratelimit-policy'), path).toBe(POLICY)
      expect(response.headers.get('ratelimit'), path).toMatch(
        /^"discovery";a=11[3-8];w=45$/
      )
    }
  })

  it('counts every spelling of a discovery path that the router serves', async () => {
    for (const path of [
      '/openapi.json/',
      '//openapi.json',
      '/OPENAPI.json',
      '/%6fpenapi.json',
      '/.well-known/mcp.json/',
      '/.well-known/oauth-authorization-server/?x=1',
    ]) {
      const response = await get(path, '198.51.100.5')
      expect(response.status, path).toBe(200)
      expect(response.headers.get('ratelimit'), path).toMatch(/^"discovery";/)
    }
  })

  it('serves HEAD of the server card like GET, with the fields', async () => {
    const response = await handler(
      new Request(`${SERVER_URL}/mcp/server-card`, {
        method: 'HEAD',
        headers: { 'x-real-ip': '198.51.100.6' },
      })
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('ratelimit-policy')).toBe(POLICY)
  })

  it('leaves the health check, the MCP endpoint and the paths the card does not serve out', async () => {
    for (const path of ['/health', '/mcp', '/mcp/server-card/']) {
      const response = await get(path, '198.51.100.1')
      expect(response.headers.get('ratelimit'), path).toBeNull()
      expect(response.headers.get('ratelimit-policy'), path).toBeNull()
    }
  })

  it('sends no RateLimit fields on a 304, as the draft asks of 3xx responses', async () => {
    const card = await get('/mcp/server-card', '198.51.100.4')
    const notModified = await handler(
      new Request(`${SERVER_URL}/mcp/server-card`, {
        headers: {
          'x-real-ip': '198.51.100.4',
          'if-none-match': card.headers.get('etag') ?? '',
        },
      })
    )
    expect(notModified.status).toBe(304)
    expect(notModified.headers.get('ratelimit')).toBeNull()
    expect(notModified.headers.get('ratelimit-policy')).toBeNull()
  })

  it('lets an address past the 10,000 it tracks through uncounted, while a tracked one still gets 429', async () => {
    await advance(60 - ((Number(clock.currentTimeMillisUnsafe()) / 1000) % 60))
    for (let request = 1; request <= 121; request++) {
      await get('/.well-known/oauth-protected-resource', '10.0.0.1')
    }
    for (let client = 1; client < 10_000; client++) {
      await get(
        '/.well-known/oauth-protected-resource',
        `10.${client >> 8}.${client & 255}.2`
      )
    }

    for (let request = 1; request <= 130; request++) {
      const fresh = await get(
        '/.well-known/oauth-protected-resource',
        '10.200.0.1'
      )
      expect(fresh.status, `request ${request}`).toBe(200)
      expect(fresh.headers.get('ratelimit'), `request ${request}`).toBeNull()
      expect(fresh.headers.get('ratelimit-policy')).toBeNull()
    }
    const tracked = await get(
      '/.well-known/oauth-protected-resource',
      '10.0.0.1'
    )
    expect(tracked.status).toBe(429)
    expect(tracked.headers.get('ratelimit')).toMatch(/^"discovery";a=0;/)
  }, 30_000)

  it('answers 429 with a problem and Retry-After once an address spends the quota, until the window ends', async () => {
    const address = '198.51.100.2'
    await advance(60 - ((Number(clock.currentTimeMillisUnsafe()) / 1000) % 60))
    await advance(20)
    for (let request = 1; request <= 120; request++) {
      const response = await get('/.well-known/mcp.json', address)
      expect(response.status, `request ${request}`).toBe(200)
    }

    const limited = await get('/.well-known/mcp.json', address)
    expect(limited.status).toBe(429)
    expect(limited.headers.get('content-type')).toBe('application/problem+json')
    expect(limited.headers.get('retry-after')).toBe('40')
    expect(limited.headers.get('ratelimit')).toBe('"discovery";a=0;w=40')
    expect(limited.headers.get('ratelimit-policy')).toBe(POLICY)
    expect(await limited.json()).toMatchObject({
      type: 'about:blank',
      status: 429,
      title: 'Too Many Requests',
      code: 'too_many_requests',
    })

    const card = await get('/mcp/server-card', address)
    expect(card.status).toBe(429)
    expect(card.headers.get('access-control-allow-origin')).toBe('*')
    expect(card.headers.get('access-control-expose-headers')).toBe(
      'ETag, RateLimit, RateLimit-Policy, Retry-After'
    )

    expect((await get('/openapi.json', '198.51.100.3')).status).toBe(200)

    await advance(40)
    const restored = await get('/.well-known/mcp.json', address)
    expect(restored.status).toBe(200)
    expect(restored.headers.get('ratelimit')).toBe('"discovery";a=119;w=60')
  })
})

describe('a request that names no client address', () => {
  it('is never counted, so it gets no 429 and no RateLimit fields, and is warned about once', async () => {
    for (let request = 1; request <= 130; request++) {
      const response = await handler(
        new Request(`${SERVER_URL}/.well-known/mcp.json`)
      )
      expect(response.status, `request ${request}`).toBe(200)
      expect(response.headers.get('ratelimit')).toBeNull()
      expect(response.headers.get('ratelimit-policy')).toBeNull()
    }
    expect(warnings).toEqual([
      [
        'discovery got no client address (x-real-ip), so requests with none are not counted',
      ],
    ])
  })
})
