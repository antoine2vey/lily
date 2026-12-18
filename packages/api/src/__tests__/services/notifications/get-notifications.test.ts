import { mockNotifications } from '@lily/api/__tests__/fixtures/notifications'
import { notificationMocks } from '@lily/api/__tests__/mocks/notification-table'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { getNotifications } from '@lily/api/services/notifications/endpoints/get-notifications'
import { Array, Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

describe('getNotifications', () => {
  const createTestLayer = (userId: string = 'user-1') =>
    Layer.mergeAll(
      notificationMocks([...mockNotifications]).inbox,
      createMockCurrentUser({ id: userId })
    )

  it('should return notifications for the current user with pagination info', async () => {
    const result = await Effect.runPromise(
      getNotifications({}).pipe(Effect.provide(createTestLayer()))
    )

    expect(result.items.length).toBe(2)
    expect(Array.every(result.items, (n) => n.userId === 'user-1')).toBe(true)
    expect(result.total).toBe(2)
    expect(result.page).toBe(1)
    expect(result.limit).toBe(20)
    expect(result.hasMore).toBe(false)
  })
})
