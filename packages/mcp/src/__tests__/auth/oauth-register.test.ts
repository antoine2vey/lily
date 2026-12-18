import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { ClientMetadata } from '@lily/mcp/auth/client-metadata'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import { OAuthRoutes } from '@lily/mcp/auth/oauth-routes'
import { OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { Clock, ConfigProvider, DateTime, Effect, Layer, Logger } from 'effect'
import { HttpRouter } from 'effect/http'
import { TestClock } from 'effect/testing'
import { afterAll, describe, expect, it } from 'vitest'

const SERVER_URL = 'http://localhost:3001'
const NOW = 1_800_000_000_000
const clock = Effect.runSync(Effect.scoped(TestClock.make()))
await Effect.runPromise(clock.setTime(NOW))

let attempts = 0
let counted = 0
let windowAgeSeconds = 20 * 60
const warnings: Array<unknown> = []

const { handler, dispose } = HttpRouter.toWebHandler(
  OAuthRoutes.pipe(
    Layer.provideMerge(
      OAuthServiceLive.pipe(
        Layer.provide(Layer.mock(ClientMetadata)({})),
        Layer.provideMerge(
          Layer.mock(OAuthRepository)({
            countAttempt: () =>
              Effect.sync(() => {
                counted++
                return {
                  count: attempts,
                  windowStart: DateTime.makeUnsafe(
                    NOW - windowAgeSeconds * 1000
                  ),
                }
              }),
          })
        )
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

const register = (
  body: string,
  address: Record<string, string> = { 'x-real-ip': '198.51.100.1' }
) =>
  handler(
    new Request(`${SERVER_URL}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...address },
      body,
    })
  )

describe('POST /oauth/register', () => {
  it('answers a body that is not JSON with an RFC 6749 invalid_request error', async () => {
    attempts = 1
    const response = await register('redirect_uris=http://127.0.0.1/callback')

    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toMatch(/^application\/json\b/)
    expect(await response.json()).toEqual({
      error: 'invalid_request',
      error_description: expect.stringMatching(/\S/),
    })
  })

  it('reports the registration quota and what is left of it', async () => {
    attempts = 3
    const response = await register('{}')

    expect(response.headers.get('ratelimit-policy')).toBe(
      '"oauth-register";q=300;w=3600'
    )
    expect(response.headers.get('ratelimit')).toBe(
      '"oauth-register";a=297;w=2400'
    )
    expect(response.headers.get('retry-after')).toBeNull()
  })

  it('lets the 300th registration from one address in the window through', async () => {
    attempts = 300
    const response = await register('{}')

    expect(response.status).toBe(400)
    expect(response.headers.get('ratelimit')).toBe(
      '"oauth-register";a=0;w=2400'
    )
  })

  it('answers the 301st registration in the window with 429, Retry-After and an RFC 6749 error', async () => {
    attempts = 301
    const response = await register('{}')

    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('2400')
    expect(response.headers.get('ratelimit')).toBe(
      '"oauth-register";a=0;w=2400'
    )
    expect(await response.json()).toEqual({
      error: 'invalid_request',
      error_description: expect.stringMatching(/\S/),
    })
  })

  it('never reports an effective window or a Retry-After of 0 seconds', async () => {
    attempts = 301
    windowAgeSeconds = 3600
    const response = await register('{}')
    windowAgeSeconds = 20 * 60

    expect(response.headers.get('retry-after')).toBe('1')
    expect(response.headers.get('ratelimit')).toBe('"oauth-register";a=0;w=1')
  })

  it('counts no registration that names no client address, and warns once', async () => {
    attempts = 301
    counted = 0
    const first = await register('{}', {})
    const second = await register('{}', {})

    expect(counted).toBe(0)
    for (const response of [first, second]) {
      expect(response.status).toBe(400)
      expect(response.headers.get('ratelimit')).toBeNull()
      expect(response.headers.get('ratelimit-policy')).toBeNull()
    }
    expect(warnings).toEqual([
      [
        'oauth-register got no client address (x-real-ip), so requests with none are not counted',
      ],
    ])
  })
})

describe('an OAuth form body that cannot be read', () => {
  it.each(['/oauth/token', '/oauth/revoke'])(
    'answers POST %s with an RFC 6749 invalid_request error',
    async (path) => {
      const response = await handler(
        new Request(`${SERVER_URL}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new ReadableStream({
            start: (controller) => controller.error(new Error('reset')),
          }),
          duplex: 'half',
        } as RequestInit)
      )

      expect(response.status).toBe(400)
      expect(response.headers.get('content-type')).toMatch(
        /^application\/json\b/
      )
      expect(await response.json()).toMatchObject({ error: 'invalid_request' })
    }
  )
})
