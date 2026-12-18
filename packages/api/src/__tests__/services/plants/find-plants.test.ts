import { mockPlants } from '@lily/api/__tests__/fixtures/plants'
import { mockUsers } from '@lily/api/__tests__/fixtures/users'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { findPlants } from '@lily/api/services/plants/endpoints/find-plants'
import { Array, Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const createTestLayer = (userId = 'user-1') =>
  Layer.mergeAll(
    createMockPlantRepository({ plants: mockPlants }),
    createMockCurrentUser({ id: userId }),
    createMockUserRepository([...mockUsers])
  )

describe('findPlants', () => {
  it('should return only plants for the current user', async () => {
    const result = await Effect.runPromise(
      findPlants({}).pipe(Effect.provide(createTestLayer('user-1')))
    )

    expect(Array.every(result.items, (p) => p.userId === 'user-1')).toBe(true)
    expect(result.total).toBe(2)
  })
})
