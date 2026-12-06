import { clientFor } from '@lily/mcp/api-access'
import { Array, Effect, pipe } from 'effect'

/**
 * Queries the plant care knowledge base via the API's RAG endpoint.
 * Returns relevant knowledge that can answer plant care questions.
 */
export const askPlantQuestionEffect = Effect.fn('MCP.askPlantQuestion')(
  function* (params: { question: string; plantName?: string }) {
    const apiClient = yield* clientFor('ask_plant_question')

    const result = yield* apiClient.queryKnowledge(
      params.question,
      params.plantName
    )

    if (Array.isArrayEmpty(result.sources as unknown[])) {
      return 'No relevant information found in the knowledge base for this question. Try rephrasing your question or asking about common houseplant topics.'
    }

    const sourceLines = pipe(
      result.sources,
      Array.map(
        (s) =>
          `- **${s.title}** (relevance: ${Math.round(s.similarity * 100)}%)\n  ${s.content}`
      )
    )

    return `${result.answer}\n\n### Sources\n${Array.join(sourceLines, '\n')}`
  }
)
