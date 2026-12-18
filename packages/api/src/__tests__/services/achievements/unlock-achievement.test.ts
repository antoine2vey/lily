import { createTestUserAchievement } from '@lily/api/__tests__/fixtures/achievements'
import { createMockAchievementRepository } from '@lily/api/__tests__/mocks/achievement.repository'
import { unlockAchievement } from '@lily/api/services/achievements/endpoints/unlock-achievement'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { ForbiddenError } from '@lily/shared/errors/admin'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const createCurrentUserLayer = (
  userId: string,
  role: 'user' | 'admin' = 'admin'
) =>
  Layer.succeed(CurrentUser, {
    id: userId,
    email: 'test@test.com',
    name: 'Test User',

    firstName: null,

    lastName: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    role,
    status: 'active' as const,
  })

describe('unlockAchievement', () => {
  const userId = 'user-1'

  const createTestLayer = (
    achievements: Parameters<
      typeof createMockAchievementRepository
    >[0]['achievements'],
    uid = userId
  ) =>
    Layer.merge(
      createMockAchievementRepository({ achievements }),
      createCurrentUserLayer(uid)
    )

  it('should fail with ForbiddenError when non-admin tries to unlock', async () => {
    const nonAdminLayer = Layer.merge(
      createMockAchievementRepository({ achievements: [] }),
      createCurrentUserLayer(userId, 'user')
    )

    const result = await Effect.runPromiseExit(
      unlockAchievement({ achievement: 'PLANT_COLLECTOR' }).pipe(
        Effect.provide(nonAdminLayer)
      )
    )

    expect(failureOf(result)).toBeInstanceOf(ForbiddenError)
  })

  it('should preserve original unlock time when returning existing', async () => {
    const originalUnlockTime = new Date('2024-01-15T10:00:00Z')
    const existingAchievement = createTestUserAchievement({
      userId,
      achievement: 'SCAN_CHAMP',
      unlockedAt: originalUnlockTime,
    })

    const result = await Effect.runPromise(
      unlockAchievement({ achievement: 'SCAN_CHAMP' }).pipe(
        Effect.provide(createTestLayer([existingAchievement]))
      )
    )

    expect(result.unlockedAt).toEqual(originalUnlockTime)
  })
})
