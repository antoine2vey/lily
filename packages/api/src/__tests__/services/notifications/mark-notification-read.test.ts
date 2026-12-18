import { mockNotifications } from '@lily/api/__tests__/fixtures/notifications'
import { notificationMocks } from '@lily/api/__tests__/mocks/notification-table'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { markNotificationRead } from '@lily/api/services/notifications/endpoints/mark-notification-read'
import { NotificationNotFoundError } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

describe('markNotificationRead', () => {
  const createTestLayer = (userId: string = 'user-1') =>
    Layer.mergeAll(
      notificationMocks([...mockNotifications]).inbox,
      createMockCurrentUser({ id: userId })
    )

  it('should mark notification as read', async () => {
    const result = await Effect.runPromise(
      markNotificationRead('notification-1').pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(result.isRead).toBe(true)
    expect(result.id).toBe('notification-1')
  })

  it('should fail when notification does not exist', async () => {
    const exit = await Effect.runPromiseExit(
      markNotificationRead('non-existent').pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(failureOf(exit)).toBeInstanceOf(NotificationNotFoundError)
  })

  it('should fail when notification belongs to another user', async () => {
    const exit = await Effect.runPromiseExit(
      markNotificationRead('notification-3').pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(failureOf(exit)).toBeInstanceOf(NotificationNotFoundError)
  })
})
