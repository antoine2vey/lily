import { AuthenticationByUserIdLive } from '@lily/api/__tests__/mocks/auth'
import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import { Api } from '@lily/api/api'
import { KnowledgeApiLive } from '@lily/api/services/knowledge/handlers'
import {
  type RagRetrieveParams,
  RagService,
} from '@lily/api/services/rag/service'
import { RateLimitExceededError } from '@lily/api/services/rate-limiter/errors'
import {
  RATE_LIMITS,
  RateLimiterService,
} from '@lily/api/services/rate-limiter/service'
import { API_PREFIX } from '@lily/shared'
import type { ChunkSearchResult } from '@lily/shared/knowledge'
import { Effect, FileSystem, Layer, Path } from 'effect'
import { Etag, HttpPlatform, HttpRouter } from 'effect/http'
import { HttpApi, HttpApiBuilder } from 'effect/http-api'
import { afterEach, describe, expect, it } from 'vitest'

const TestApi = HttpApi.make('Api').add(Api.groups.knowledge)

const PlatformLive = Layer.mergeAll(
  Path.layer,
  Etag.layer,
  HttpPlatform.layer
).pipe(Layer.provideMerge(FileSystem.layerNoop({})))

const makeChunk = (
  overrides: Partial<ChunkSearchResult> = {}
): ChunkSearchResult => ({
  id: 'chunk-1',
  content: 'Water monstera weekly',
  source: 'plant-guide',
  similarity: 0.85,
  metadata: null,
  ...overrides,
})

const makeRag = (chunks: ReadonlyArray<ChunkSearchResult>) => {
  const queries: Array<string> = []
  const layer = Layer.succeed(
    RagService,
    RagService.of({
      retrieve: ({ query }: RagRetrieveParams) =>
        Effect.sync(() => {
          queries.push(query)
          return [...chunks]
        }),
      formatContext: (found: Array<ChunkSearchResult>) =>
        found.map((c) => `[${c.source}]: ${c.content}`).join('\n'),
    })
  )
  return { queries, layer }
}

const refusingOnly = (spentKey: string): Layer.Layer<RateLimiterService> =>
  Layer.succeed(
    RateLimiterService,
    RateLimiterService.of({
      checkRateLimit: (key) =>
        key === spentKey
          ? Effect.fail(new RateLimitExceededError({ retryAfter: 1200 }))
          : Effect.void,
      resetRateLimit: () => Effect.void,
    })
  )

const makeHandler = (
  rag: Layer.Layer<RagService>,
  limiter: Layer.Layer<RateLimiterService>
) =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(TestApi).pipe(
      Layer.provide(KnowledgeApiLive(Api)),
      Layer.provide(AuthenticationByUserIdLive),
      HttpRouter.provideRequest(Layer.mergeAll(rag, limiter)),
      Layer.provide(PlatformLive)
    ),
    { disableLogger: true }
  )

describe('POST /knowledge/query', () => {
  let web: ReturnType<typeof makeHandler> | undefined

  afterEach(async () => {
    await web?.dispose()
  })

  const ask = async (
    userId: string,
    body: { question: string; plantName?: string }
  ) => {
    const res = await web?.handler(
      new Request(`http://lily.test${API_PREFIX}/knowledge/query`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${userId}`,
        },
        body: JSON.stringify(body),
      })
    )
    return { status: res?.status, body: await res?.json() }
  }

  it('answers with the matching chunks and their sources', async () => {
    const rag = makeRag([
      makeChunk({ source: 'wiki', content: 'Fern care', similarity: 0.92 }),
      makeChunk({ source: 'reddit', content: 'Mist daily', similarity: 0.78 }),
    ])
    web = makeHandler(rag.layer, createMockRateLimiterService())

    expect(await ask('user-1', { question: 'fern care' })).toEqual({
      status: 200,
      body: {
        answer: '[wiki]: Fern care\n[reddit]: Mist daily',
        sources: [
          { title: 'wiki', content: 'Fern care', similarity: 0.92 },
          { title: 'reddit', content: 'Mist daily', similarity: 0.78 },
        ],
      },
    })
  })

  it('answers the fallback text when no chunk matches', async () => {
    const rag = makeRag([])
    web = makeHandler(rag.layer, createMockRateLimiterService())

    expect(await ask('user-1', { question: 'unknown topic' })).toEqual({
      status: 200,
      body: { answer: 'No relevant information found.', sources: [] },
    })
  })

  it('searches for the plant name before the question', async () => {
    const rag = makeRag([makeChunk()])
    web = makeHandler(rag.layer, createMockRateLimiterService())

    await ask('user-1', { question: 'yellow leaves', plantName: 'Monstera' })

    expect(rag.queries).toEqual(['Monstera: yellow leaves'])
  })

  it('refuses a user whose limit is spent without searching, and still answers another user', async () => {
    const rag = makeRag([makeChunk()])
    web = makeHandler(rag.layer, refusingOnly('knowledge-query:user-1'))

    expect(await ask('user-1', { question: 'how to water' })).toEqual({
      status: 429,
      body: {
        _tag: 'RateLimitExceededError',
        message: 'Rate limit exceeded. Please try again later.',
        retryAfter: 1200,
      },
    })
    expect(rag.queries).toEqual([])

    expect((await ask('user-2', { question: 'how to water' })).status).toBe(200)
    expect(rag.queries).toEqual(['how to water'])
  })

  it('answers 429 to the query past the hourly limit, without searching for it', async () => {
    const rag = makeRag([makeChunk()])
    web = makeHandler(rag.layer, createMockRateLimiterService())
    const { maxRequests, windowSeconds } = RATE_LIMITS.KNOWLEDGE_QUERY

    const statuses: Array<number | undefined> = []
    for (let i = 0; i <= maxRequests; i++) {
      statuses.push((await ask('user-1', { question: `q${i}` })).status)
    }

    expect({ maxRequests, windowSeconds }).toEqual({
      maxRequests: 30,
      windowSeconds: 3600,
    })
    expect(statuses.slice(0, maxRequests)).toEqual(
      Array.from({ length: maxRequests }, () => 200)
    )
    expect(statuses[maxRequests]).toBe(429)
    expect(rag.queries).toHaveLength(maxRequests)
    expect((await ask('user-2', { question: 'q' })).status).toBe(200)
  })
})
