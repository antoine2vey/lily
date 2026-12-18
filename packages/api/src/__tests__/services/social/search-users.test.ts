import { mockFollowUsers } from '@lily/api/__tests__/fixtures/follows'
import { createMockFollowRepository } from '@lily/api/__tests__/mocks/follow.repository'
import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { searchUsers } from '@lily/api/services/social/endpoints/search-users'
import { Array, Effect, Layer } from 'effect'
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
    createMockRateLimiterService(),
    createMockFollowRepository({
      follows,
      users: mockFollowUsers,
    })
  )

describe('searchUsers', () => {
  it('strips the leading @ of a handle', async () => {
    const result = await Effect.runPromise(
      searchUsers({ query: '@Alice', page: '1', limit: '20' }).pipe(
        Effect.provide(buildLayer())
      )
    )
    expect(Array.map(result.items, (i) => i.name)).toEqual(['Alice'])
  })

  it.each(['', ' ', 'A'])(
    'returns nothing for the too-short query %j instead of listing everyone',
    async (query) => {
      const result = await Effect.runPromise(
        searchUsers({ query, page: '1', limit: '20' }).pipe(
          Effect.provide(buildLayer())
        )
      )

      expect(result).toMatchObject({ items: [], total: 0 })
    }
  )

  it('caps the page size at 50', async () => {
    const result = await Effect.runPromise(
      searchUsers({ query: 'Alice', page: '1', limit: '100000' }).pipe(
        Effect.provide(buildLayer())
      )
    )

    expect(result.limit).toBe(50)
  })
})
