import {
  mockFollowUsers,
  mockPrivateUser,
} from '@lily/api/__tests__/fixtures/follows'
import { createMockFollowRepository } from '@lily/api/__tests__/mocks/follow.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { getPublicProfile } from '@lily/api/services/social/endpoints/get-public-profile'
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

describe('getPublicProfile', () => {
  it('should fail with UserNotPublicError for private user', async () => {
    const exit = await Effect.runPromiseExit(
      getPublicProfile(mockPrivateUser.id).pipe(Effect.provide(buildLayer()))
    )
    expect(failureOf(exit)._tag).toBe('UserNotPublicError')
  })
})
