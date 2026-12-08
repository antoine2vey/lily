import { callToolOn, connectionWith } from '@lily/mcp/__tests__/mocks/call-tool'
import { ApiClientLive } from '@lily/mcp/api-client'
import { ConfigProvider, Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { describe, expect, it } from 'vitest'

const apiAnswering = (status: number, body: string) =>
  ApiClientLive.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, (() =>
        Promise.resolve(
          new Response(body, {
            status,
            headers: { 'content-type': 'application/json' },
          })
        )) as unknown as typeof fetch)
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

const ask = (status: number, body: string) =>
  callToolOn(
    apiAnswering(status, body),
    'ask_plant_question',
    { question: 'How often do I water a fern?' },
    connectionWith(['knowledge:read'])
  )

describe('ask_plant_question when the knowledge limit is spent', () => {
  it('tells the model the wait the API gives', async () => {
    const result = await ask(
      429,
      JSON.stringify({
        _tag: 'RateLimitExceededError',
        message: 'Rate limit exceeded. Please try again in 3590 seconds.',
        retryAfter: 3590,
      })
    )

    expect(result).toEqual({
      isError: true,
      text: 'Too many requests. Try again in about 60 minutes.',
    })
  })

  it('falls back to a minute when the 429 gives no wait', async () => {
    const result = await ask(429, '')

    expect(result).toEqual({
      isError: true,
      text: 'Too many requests. Try again in a minute.',
    })
  })
})
