import { schedulesFromPlants } from '@lily/api/__tests__/fixtures/care-schedules'
import { createTestNotification } from '@lily/api/__tests__/fixtures/notifications'
import { mockPlants } from '@lily/api/__tests__/fixtures/plants'
import { mockUsers } from '@lily/api/__tests__/fixtures/users'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createMockCareLogRepository } from '@lily/api/__tests__/mocks/care-log.repository'
import { createMockCareScheduleRepository } from '@lily/api/__tests__/mocks/care-schedule.repository'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { notificationMocks } from '@lily/api/__tests__/mocks/notification-table'
import { DeliveringOutboxLive } from '@lily/api/__tests__/mocks/outbox'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { MockSqlClientLive } from '@lily/api/__tests__/mocks/sql-client'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { updateUserSettings } from '@lily/api/services/user/endpoints/update-user-settings'
import type { Notification } from '@lily/shared/notification'
import { UserSettingsUpdateRequest } from '@lily/shared/user'
import { Array as Arr, Effect, Layer, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

describe('updateUserSettings', () => {
  const createTestLayer = (userId: string) =>
    DeliveringOutboxLive.pipe(
      Layer.provideMerge(
        notificationMocks([]).over(
          Layer.mergeAll(
            createMockDelegationRepository(),
            MockSqlClientLive,
            createMockCanopyRepository(),
            createMockRateLimiterService(),
            createMockUserRepository([...mockUsers]),
            createMockCurrentUser({ id: userId }),
            createMockPlantRepository({ plants: mockPlants }),
            createMockCareLogRepository([]),
            createMockCareScheduleRepository({
              schedules: schedulesFromPlants(mockPlants),
              plants: mockPlants,
            })
          )
        )
      )
    )

  it('leaves the avatar alone when the request names an image URL', async () => {
    const request = Schema.decodeUnknownSync(UserSettingsUpdateRequest)({
      bio: 'New bio',
      image: 'https://tracker.example/pixel.png',
    })

    const result = await Effect.runPromise(
      updateUserSettings(request).pipe(
        Effect.provide(createTestLayer('user-2'))
      )
    )

    expect({ bio: result.bio, image: result.image }).toEqual({
      bio: 'New bio',
      image: 'https://example.com/avatar.png',
    })
  })

  it('drops what the user was waiting for on a preference they turn off, except a reminder a worker already holds', async () => {
    const due = (overrides: Partial<Notification>) =>
      createTestNotification({
        userId: 'user-1',
        status: 'pending',
        ...overrides,
      })
    const notifications = [
      due({ id: 'care', type: 'watering_reminder', plantId: 'plant-1' }),
      due({ id: 'tip', type: 'daily_tip' }),
      due({ id: 'social', type: 'new_follower' }),
      due({
        id: 'in-flight',
        type: 'watering_reminder',
        plantId: 'plant-1',
        status: 'queued',
      }),
    ]
    const layer = DeliveringOutboxLive.pipe(
      Layer.provideMerge(
        notificationMocks(notifications, {
          deliveryClaims: { 'in-flight': 'message-1' },
        }).over(
          Layer.mergeAll(
            createMockDelegationRepository(),
            MockSqlClientLive,
            createMockCanopyRepository(),
            createMockRateLimiterService(),
            createMockUserRepository([...mockUsers]),
            createMockCurrentUser({ id: 'user-1' }),
            createMockPlantRepository({ plants: mockPlants }),
            createMockCareLogRepository([]),
            createMockCareScheduleRepository({
              schedules: schedulesFromPlants(mockPlants),
              plants: mockPlants,
            })
          )
        )
      )
    )

    await Effect.runPromise(
      updateUserSettings({
        notifications: { careReminders: false, tips: false },
      }).pipe(Effect.provide(layer))
    )

    expect(Arr.map(notifications, (n) => n.id)).toEqual(['social', 'in-flight'])
  })
})
