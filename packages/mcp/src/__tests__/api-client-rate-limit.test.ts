import {
  ApiClient,
  ApiClientLive,
  ApiRateLimitedError,
} from '@lily/mcp/api-client'
import { ExternalServiceError } from '@lily/shared'
import { ConfigProvider, Effect, Exit, Layer, Option } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { describe, expect, it } from 'vitest'

/** What the real client makes of the answer to a sign-in link. */
const sendMagicLinkAgainst = (answer: () => Response) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const api = yield* ApiClient
      return yield* Effect.exit(
        api.sendMagicLink({
          email: 'alice@example.com',
          callbackUrl: 'http://localhost:3001/verify?pending=p',
        })
      )
    }).pipe(
      Effect.provide(
        ApiClientLive.pipe(
          Layer.provide(FetchHttpClient.layer),
          Layer.provide(
            Layer.succeed(FetchHttpClient.Fetch, (() =>
              Promise.resolve(answer())) as unknown as typeof fetch)
          ),
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                API_BASE_URL: 'http://api.test',
                SERVICE_TOKEN_SECRET: 'secret',
              })
            )
          )
        )
      )
    )
  )

const failureOf = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.findErrorOption(exit).pipe(Option.getOrUndefined)

const json = (status: number, body: string) => () =>
  new Response(body, {
    status,
    headers: { 'content-type': 'application/json' },
  })

describe('a sign-in link the API refuses because a limit is spent', () => {
  it('keeps the wait the API gives', async () => {
    const exit = await sendMagicLinkAgainst(
      json(
        429,
        JSON.stringify({
          _tag: 'RateLimitExceededError',
          message: 'Rate limit exceeded. Please try again in 3597 seconds.',
          retryAfter: 3597,
        })
      )
    )

    expect(failureOf(exit)).toEqual(
      new ApiRateLimitedError({ retryAfter: Option.some(3597) })
    )
  })

  it.each([
    ['the shortest', '{"retryAfter":1}', 1],
    ['the longest', '{"retryAfter":3600}', 3600],
  ])('reads %s wait it accepts', async (_, body, seconds) => {
    expect(failureOf(await sendMagicLinkAgainst(json(429, body)))).toEqual(
      new ApiRateLimitedError({ retryAfter: Option.some(seconds) })
    )
  })

  it.each([
    ['no wait', '{"retryAfter":0}'],
    ['a wait past the hour', '{"retryAfter":3601}'],
    ['a wait of 1e21 seconds', '{"retryAfter":1e21}'],
    ['a negative wait', '{"retryAfter":-3}'],
    ['a fractional wait', '{"retryAfter":60.5}'],
    ['a wait written as a string', '{"retryAfter":"60"}'],
    ['a body without a wait', '{"message":"slow down"}'],
    ['an empty body', ''],
  ])('is still a spent limit, with no wait, for %s', async (_, body) => {
    expect(failureOf(await sendMagicLinkAgainst(json(429, body)))).toEqual(
      new ApiRateLimitedError({ retryAfter: Option.none() })
    )
  })

  it('is still a spent limit, with no wait, when a proxy answers 429 in HTML', async () => {
    const exit = await sendMagicLinkAgainst(
      () =>
        new Response('<html>Too Many Requests</html>', {
          status: 429,
          headers: { 'content-type': 'text/html', 'retry-after': '30' },
        })
    )

    expect(failureOf(exit)).toEqual(
      new ApiRateLimitedError({ retryAfter: Option.none() })
    )
  })

  it.each([
    [503, '{"retryAfter":5}'],
    [
      400,
      '{"_tag":"AuthError","message":"Invalid email format","retryAfter":5}',
    ],
  ])('reads a %s as a failure, not a spent limit', async (status, body) => {
    const error = failureOf(await sendMagicLinkAgainst(json(status, body)))

    expect(error).toBeInstanceOf(ExternalServiceError)
    expect(error).toMatchObject({
      _tag: 'ExternalServiceError',
      statusCode: status,
    })
  })
})

describe('a sign-in link the API sends', () => {
  it('keeps the code the API gives a reviewer address', async () => {
    const exit = await sendMagicLinkAgainst(
      json(200, '{"message":"Magic link sent","instantCode":"code-1"}')
    )

    expect(exit).toEqual(
      Exit.succeed({ message: 'Magic link sent', instantCode: 'code-1' })
    )
  })

  it('has no code for any other address', async () => {
    const exit = await sendMagicLinkAgainst(
      json(200, '{"message":"Magic link sent"}')
    )

    expect(exit).toEqual(Exit.succeed({ message: 'Magic link sent' }))
  })
})
