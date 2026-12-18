import { mockRooms } from '@lily/api/__tests__/fixtures/rooms'
import { createMockRoomRepository } from '@lily/api/__tests__/mocks/room.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { findRooms } from '@lily/api/services/rooms/endpoints/find-rooms'
import { Array, Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const createTestLayer = (userId = 'user-1') =>
  Layer.mergeAll(
    createMockRoomRepository(mockRooms),
    createMockCurrentUser({ id: userId })
  )

describe('findRooms', () => {
  it('should return rooms for the current user', async () => {
    const result = await Effect.runPromise(
      findRooms({ includeCanopy: false }).pipe(
        Effect.provide(createTestLayer())
      )
    )

    expect(result.length).toBe(2)
    expect(Array.every(result, (r) => r.userId === 'user-1')).toBe(true)
  })
})
