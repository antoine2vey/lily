import { createMockGCSService } from '@lily/api/__tests__/mocks/gcs.service'
import {
  resolveImageUrls,
  resolveMessageImageUrls,
} from '@lily/api/services/ai-chat/resolve-image-urls'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

describe('resolve-image-urls', () => {
  describe('resolveImageUrls', () => {
    it('should pass through items without imageUrl unchanged', async () => {
      const items = [
        { id: '1', imageUrl: undefined },
        { id: '2', imageUrl: 'photos/plant-2.jpg' },
      ]

      const result = await Effect.runPromise(
        resolveImageUrls(items).pipe(Effect.provide(createMockGCSService()))
      )

      expect(result[0]?.imageUrl).toBeUndefined()
      expect(result[1]?.imageUrl).toContain('signed=true')
    })
  })

  describe('resolveMessageImageUrls', () => {
    it('should resolve file part URLs in messages', async () => {
      const messages = [
        {
          id: 'msg-1',
          role: 'user' as const,
          parts: [
            { type: 'text' as const, text: 'Hello' },
            {
              type: 'file' as const,
              url: 'chat-images/img-1.jpg',
              mediaType: 'image/jpeg',
            },
          ],
          createdAt: new Date(),
        },
      ]

      const result = await Effect.runPromise(
        resolveMessageImageUrls(messages).pipe(
          Effect.provide(createMockGCSService())
        )
      )

      expect(result).toHaveLength(1)
      const filePart = result[0]?.parts.find(
        (p: { type: string }) => p.type === 'file'
      )
      expect((filePart as { url: string }).url).toContain('signed=true')
    })
  })
})
