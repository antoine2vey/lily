import { createMockApiClient } from '@lily/mcp/__tests__/mocks/api-client'
import { OAuthRepository } from '@lily/mcp/auth/oauth-repository'
import { OAuthRoutes } from '@lily/mcp/auth/oauth-routes'
import { OAuthServiceLive } from '@lily/mcp/auth/oauth-service'
import { ConfigProvider, Effect, Layer } from 'effect'
import { HttpRouter } from 'effect/http'
import { afterAll, describe, expect, it } from 'vitest'

const SERVER_URL = 'http://localhost:3001'

const { handler, dispose } = HttpRouter.toWebHandler(
  OAuthRoutes.pipe(
    Layer.provideMerge(
      OAuthServiceLive.pipe(
        Layer.provideMerge(
          Layer.mock(OAuthRepository)({
            countAttempt: () => Effect.succeed(1),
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

describe('POST /oauth/register', () => {
  it('answers a body that is not JSON with an RFC 6749 invalid_request error', async () => {
    const response = await handler(
      new Request(`${SERVER_URL}/oauth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'redirect_uris=http://127.0.0.1/callback',
      })
    )

    expect(response.status).toBe(400)
    expect(response.headers.get('content-type')).toMatch(/^application\/json\b/)
    expect(await response.json()).toEqual({
      error: 'invalid_request',
      error_description: expect.stringMatching(/\S/),
    })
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
