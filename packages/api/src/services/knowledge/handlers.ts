import type { Api } from '@lily/api/api'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { withInfraErrorsAsDefect } from '@lily/api/services/helpers/error-handling'
import type { KnowledgeQueryRequest } from '@lily/api/services/knowledge/api'
import { RagService } from '@lily/api/services/rag/service'
import {
  RATE_LIMITS,
  RateLimiterService,
} from '@lily/api/services/rate-limiter/service'
import { Array, Effect, Option, pipe } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'

const queryKnowledge = Effect.fn('KnowledgeService.queryKnowledge')(function* (
  params: KnowledgeQueryRequest
) {
  const user = yield* CurrentUser
  const rateLimiter = yield* RateLimiterService
  const ragService = yield* RagService

  yield* rateLimiter.checkRateLimit(
    `knowledge-query:${user.id}`,
    RATE_LIMITS.KNOWLEDGE_QUERY
  )

  const query = pipe(
    Option.fromNullishOr(params.plantName),
    Option.match({
      onNone: () => params.question,
      onSome: (name) => `${name}: ${params.question}`,
    })
  )

  const chunks = yield* ragService.retrieve({ query, limit: 5 })
  const answer = ragService.formatContext(chunks)

  const sources = Array.map(chunks, (chunk) => ({
    title: chunk.source,
    content: chunk.content,
    similarity: chunk.similarity,
  }))

  return {
    answer: answer || 'No relevant information found.',
    sources,
  }
})

export const KnowledgeApiLive = (api: Api) =>
  HttpApiBuilder.group(api, 'knowledge', (handlers) =>
    handlers.handle('queryKnowledge', ({ payload }) =>
      queryKnowledge(payload).pipe(withInfraErrorsAsDefect)
    )
  )
