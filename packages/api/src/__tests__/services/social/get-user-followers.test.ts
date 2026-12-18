import {
  mockFollowUsers,
  mockPrivateUser as privateUser,
} from '@lily/api/__tests__/fixtures/follows'
import { createMockFollowRepository } from '@lily/api/__tests__/mocks/follow.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { getUserFollowers } from '@lily/api/services/social/endpoints/get-user-followers'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const currentUserId = 'user-1'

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
    })
  )

describe('getUserFollowers', () => {
  it('should fail with UserNotPublicError for private user', async () => {
    const exit = await Effect.runPromiseExit(
      getUserFollowers(privateUser.id, { page: '1', limit: '20' }).pipe(
        Effect.provide(buildLayer())
      )
    )
    expect(failureOf(exit)._tag).toBe('UserNotPublicError')
  })
})
