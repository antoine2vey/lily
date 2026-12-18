import { failureOf } from '@lily/shared/testing'
import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>()
  return {
    ...actual,
    generateText: vi.fn(),
    Output: {
      object: vi.fn((opts: unknown) => opts),
    },
  }
})

vi.mock('@ai-sdk/openai', () => ({
  openai: vi.fn(() => 'mock-model'),
}))

import { enrichChunk } from '@lily/api/services/knowledge-ingestion/processing/enrichment'
import { generateText } from 'ai'

const mockedGenerateText = vi.mocked(generateText)

describe('enrichChunk', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('should return OpenAIError on failure', async () => {
    vi.useFakeTimers()
    mockedGenerateText.mockRejectedValue(new Error('API error'))

    const exitPromise = Effect.runPromiseExit(enrichChunk('some content'))
    await vi.runAllTimersAsync()
    const exit = await exitPromise

    expect(failureOf(exit)._tag).toBe('OpenAIError')
  })
})
