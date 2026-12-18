import { mockUsers } from '@lily/api/__tests__/fixtures/users'
import { createMockAchievementRepository } from '@lily/api/__tests__/mocks/achievement.repository'
import { createMockCareLogRepository } from '@lily/api/__tests__/mocks/care-log.repository'
import { createMockDeviceTokenRepository } from '@lily/api/__tests__/mocks/device-token.repository'
import { createMockRoomRepository } from '@lily/api/__tests__/mocks/room.repository'
import { createMockSubscriptionRepository } from '@lily/api/__tests__/mocks/subscription.repository'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { getUserOverview } from '@lily/api/services/admin/endpoints/get-user-overview'
import type { userSubscriptions } from '@lily/db/schema'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

type SubRow = typeof userSubscriptions.$inferSelect

const makeSubRow = (overrides: Partial<SubRow> = {}): SubRow => ({
  id: 'sub-1',
  userId: 'user-1',
  tier: 'paid',
  status: 'active',
  trialStartsAt: null,
  trialEndsAt: null,
  currentPeriodStart: new Date('2026-01-01'),
  currentPeriodEnd: new Date('2099-12-31'),
  canceledAt: null,
  externalSubscriptionId: null,
  externalCustomerId: null,
  provider: 'revenuecat',
  productId: null,
  store: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  ...overrides,
})

describe('getUserOverview', () => {
  it('fails with UserNotFoundError when the user does not exist', async () => {
    const result = await Effect.runPromiseExit(
      getUserOverview('non-existent').pipe(
        Effect.provide(
          Layer.mergeAll(
            createMockUserRepository([...mockUsers]),
            createMockSubscriptionRepository({}),
            createMockCareLogRepository([]),
            createMockAchievementRepository({ achievements: [] }),
            createMockDeviceTokenRepository([]),
            createMockRoomRepository([])
          )
        )
      )
    )

    expect(failureOf(result)._tag).toBe('UserNotFoundError')
  })

  it('flags isStorePayer for an active paid sub with an external id', async () => {
    const result = await Effect.runPromise(
      getUserOverview('user-1').pipe(
        Effect.provide(
          Layer.mergeAll(
            createMockUserRepository([...mockUsers]),
            createMockSubscriptionRepository({
              subscription: makeSubRow({
                externalSubscriptionId: 'rc_123',
                store: 'APP_STORE',
                productId: 'lily_monthly',
              }),
              tier: 'paid',
            }),
            createMockCareLogRepository([], { countByUser: { 'user-1': 0 } }),
            createMockAchievementRepository({
              achievements: [],
              plantCount: 0,
            }),
            createMockDeviceTokenRepository([]),
            createMockRoomRepository([])
          )
        )
      )
    )

    expect(result.isStorePayer).toBe(true)
    expect(result.store).toBe('APP_STORE')
    expect(result.productId).toBe('lily_monthly')
  })

  it('does not flag isStorePayer for an admin-gifted sub (no external id)', async () => {
    const result = await Effect.runPromise(
      getUserOverview('user-1').pipe(
        Effect.provide(
          Layer.mergeAll(
            createMockUserRepository([...mockUsers]),
            createMockSubscriptionRepository({
              subscription: makeSubRow({ externalSubscriptionId: null }),
              tier: 'paid',
            }),
            createMockCareLogRepository([]),
            createMockAchievementRepository({ achievements: [] }),
            createMockDeviceTokenRepository([]),
            createMockRoomRepository([])
          )
        )
      )
    )

    expect(result.isStorePayer).toBe(false)
  })
})
