import { mockRooms } from '@lily/api/__tests__/fixtures/rooms'
import { createMockCanopyRepository } from '@lily/api/__tests__/mocks/canopy.repository'
import { createMockRoomRepository } from '@lily/api/__tests__/mocks/room.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { deleteRoom } from '@lily/api/services/rooms/endpoints/delete-room'
import { failureOf } from '@lily/shared/testing'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const createTestLayer = (userId = 'user-1') =>
  Layer.mergeAll(
    createMockRoomRepository(mockRooms),
    createMockCanopyRepository(),
    createMockCurrentUser({ id: userId })
  )

describe('deleteRoom', () => {
  it('should fail when user tries to delete another users room', async () => {
    // room-3 belongs to user-2
    const result = await Effect.runPromiseExit(
      deleteRoom({ id: 'room-3' }).pipe(
        Effect.provide(createTestLayer('user-1'))
      )
    )

    expect(failureOf(result)._tag).toBe('RoomNotFoundError')
  })
})
