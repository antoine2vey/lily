import { mockChatMessages } from '@lily/api/__tests__/fixtures/chat'
import { createMockChatRepository } from '@lily/api/__tests__/mocks/chat.repository'
import { createMockGCSService } from '@lily/api/__tests__/mocks/gcs.service'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { getChatHistory } from '@lily/api/services/ai-chat/endpoints/get-chat-history'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

describe('getChatHistory', () => {
  const createTestLayer = (messages = [...mockChatMessages]) =>
    Layer.mergeAll(
      createMockChatRepository({ messages }),
      createMockCurrentUser({ id: 'user-1' }),
      createMockGCSService()
    )

  it('should respect page and limit parameters', async () => {
    const result = await Effect.runPromise(
      getChatHistory({
        conversationId: 'conv-plant-1',
        page: 1,
        limit: 2,
      }).pipe(Effect.provide(createTestLayer()))
    )

    expect(result.items.length).toBe(2)
    expect(result.total).toBe(3)
    expect(result.hasMore).toBe(true)
    expect(result.page).toBe(1)
    expect(result.limit).toBe(2)
  })
})
