import { createTestUser } from '@lily/api/__tests__/fixtures/users'
import { createMockFollowRepository } from '@lily/api/__tests__/mocks/follow.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { unfollowUser } from '@lily/api/services/social/endpoints/unfollow-user'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const currentUserId = 'current-user'
const targetUser = createTestUser({
  id: 'target-user',
  name: 'Target User',
  publicProfile: true,
})

const mockFollowUsers = [
  {
    id: targetUser.id,
    name: targetUser.name,
    image: targetUser.image,
    bio: targetUser.bio,
    plantCount: 5,
    publicProfile: true,
    shareGrowthData: true,
    createdAt: targetUser.createdAt,
  },
]

const buildLayer = (
  follows: Array<{
    followerId: string
    followingId: string
    createdAt: Date
  }> = []
) =>
  Layer.mergeAll(
    createMockCurrentUser({ id: currentUserId }),
    createMockFollowRepository({
      follows,
      users: mockFollowUsers,
    }),
    createMockUserRepository([targetUser])
  )

describe('unfollowUser', () => {
  it('should fail with NotFollowingError when not currently following', async () => {
    const exit = await Effect.runPromiseExit(
      unfollowUser(targetUser.id).pipe(Effect.provide(buildLayer()))
    )
    expect(failureOf(exit)._tag).toBe('NotFollowingError')
  })
})
