import { mockRooms } from '@lily/api/__tests__/fixtures/rooms'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createMockRoomRepository } from '@lily/api/__tests__/mocks/room.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { updateRoom } from '@lily/api/services/rooms/endpoints/update-room'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const createTestLayer = (userId = 'user-1') =>
  Layer.mergeAll(
    createMockRoomRepository(mockRooms),
    createMockCanopyRepository(),
    createMockCurrentUser({ id: userId })
  )

describe('updateRoom', () => {
  it('should fail when user tries to update another users room', async () => {
    // room-3 belongs to user-2
    const result = await Effect.runPromiseExit(
      updateRoom({ id: 'room-3', data: { name: 'test' } }).pipe(
        Effect.provide(createTestLayer('user-1'))
      )
    )

    expect(failureOf(result)._tag).toBe('RoomNotFoundError')
  })
})
