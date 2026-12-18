import { createMockDiagnosisRepository } from '@lily/api/__tests__/mocks/diagnosis.repository'
import type { ToolDeps } from '@lily/api/services/ai-chat/tools/index'
import { searchPlantKnowledgeTool } from '@lily/api/services/ai-chat/tools/search-plant-knowledge'
import type { ChunkSearchResult } from '@lily/shared/knowledge'
import type { ToolExecutionOptions } from 'ai'
import { Effect, Layer, ManagedRuntime } from 'effect'
import { describe, expect, it } from 'vitest'

const stubToolOptions: ToolExecutionOptions<{}> = {
  toolCallId: 'test-call',
  messages: [],
  context: {},
}

const mockChunks: ChunkSearchResult[] = [
  {
    id: 'chunk-1',
    content: 'Water monstera weekly',
    source: 'plant-guide',
    similarity: 0.85,
  },
  {
    id: 'chunk-2',
    content: 'Monstera prefers indirect light',
    source: 'care-tips',
    similarity: 0.78,
  },
]

const diagStub = createMockDiagnosisRepository([])

const makeDeps = async (
  layer: Layer.Layer<any>
): Promise<{
  deps: ToolDeps
  cleanup: () => Promise<void>
}> => {
  const managedRuntime = ManagedRuntime.make(layer)
  const rt = await managedRuntime.context()
  return {
    deps: {
      runtime: rt,
      userId: 'user-1',
      plantName: 'Monstera',
    },
    cleanup: () => managedRuntime.dispose(),
  }
}

describe('searchPlantKnowledgeTool', () => {
  it('prepends plant name to the query sent to RagService', async () => {
    const retrieveCalls: string[] = []
    const spyLayer = Layer.succeed(
      (await import('@lily/api/services/rag/service')).RagService,
      {
        retrieve: ({ query }: { query: string }) => {
          retrieveCalls.push(query)
          return Effect.succeed(mockChunks)
        },
        formatContext: (chunks: ChunkSearchResult[]) =>
          chunks.map((c) => c.content).join('\n'),
      } as any
    )

    const layer = Layer.mergeAll(diagStub, spyLayer)
    const { deps, cleanup } = await makeDeps(layer)

    const tool = searchPlantKnowledgeTool(deps)
    await tool.execute!({ query: 'watering schedule' }, stubToolOptions)

    expect(retrieveCalls[0]).toBe('Monstera: watering schedule')
    await cleanup()
  })
})
