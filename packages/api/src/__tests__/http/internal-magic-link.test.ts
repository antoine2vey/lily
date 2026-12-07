import { MockAlerterLive } from '@lily/api/__tests__/mocks/alerter'
import { createMockEmailService } from '@lily/api/__tests__/mocks/email.service'
import { createMockJWTService } from '@lily/api/__tests__/mocks/jwt.service'
import {
  clearMagicLinkStore,
  createMockMagicLinkRepository,
  getMagicLinkStore,
} from '@lily/api/__tests__/mocks/magic-link.repository'
import { createMockPgDrizzle } from '@lily/api/__tests__/mocks/pg-drizzle'
import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import { createMockRefreshTokenRepository } from '@lily/api/__tests__/mocks/refresh-token.repository'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { Api } from '@lily/api/api'
import { MagicLinkConfig } from '@lily/api/services/auth/endpoints/send-magic-link'
import { InternalApiLive } from '@lily/api/services/internal/handlers'
import { ServiceAuthenticationLive } from '@lily/api/services/internal/middleware.impl'
import { ConfigProvider, FileSystem, Layer, Path } from 'effect'
import { Etag, HttpPlatform, HttpRouter } from 'effect/http'
import { HttpApi, HttpApiBuilder } from 'effect/http-api'
import { afterEach, describe, expect, it } from 'vitest'

const SERVICE_SECRET = 'internal-magic-link-service-secret'
const REVIEWER = 'reviewer@example.test'

const TestApi = HttpApi.make('Api').add(Api.groups.internal)

const PlatformLive = Layer.mergeAll(
  Path.layer,
  Etag.layer,
  HttpPlatform.layer
).pipe(Layer.provideMerge(FileSystem.layerNoop({})))

const makeHandler = () =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(TestApi).pipe(
      Layer.provide(InternalApiLive(Api)),
      Layer.provide(
        ServiceAuthenticationLive.pipe(
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                SERVICE_TOKEN_SECRET: SERVICE_SECRET,
              })
            )
          )
        )
      ),
      HttpRouter.provideRequest(
        Layer.mergeAll(
          createMockMagicLinkRepository({ magicLinks: [] }),
          createMockRateLimiterService(),
          createMockEmailService(),
          createMockJWTService(),
          createMockRefreshTokenRepository(),
          createMockUserRepository([]),
          createMockPgDrizzle,
          MockAlerterLive,
          Layer.succeed(MagicLinkConfig, {
            disableVerification: false,
            reviewerEmails: [REVIEWER],
          })
        )
      ),
      Layer.provide(PlatformLive)
    ),
    { disableLogger: true }
  )

describe('POST /internal/magic-link on the wire', () => {
  let web: ReturnType<typeof makeHandler> | undefined

  afterEach(async () => {
    await web?.dispose()
    clearMagicLinkStore()
  })

  const send = async (email: string) => {
    const response = await web?.handler(
      new Request('http://lily.test/internal/magic-link', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-service-secret': SERVICE_SECRET,
        },
        body: JSON.stringify({
          email,
          callbackUrl: 'https://mcp.example/verify?pending=p1',
        }),
      })
    )
    return { status: response?.status, body: await response?.json() }
  }

  it("answers a reviewer address with its link's code", async () => {
    web = makeHandler()

    const answer = await send(REVIEWER)

    expect(answer).toEqual({
      status: 200,
      body: {
        message: 'Magic link sent',
        instantCode: getMagicLinkStore()[0]?.token,
      },
    })
  })

  it('answers any other address with no code', async () => {
    web = makeHandler()

    expect(await send('someone@example.com')).toEqual({
      status: 200,
      body: { message: 'Magic link sent' },
    })
  })
})
