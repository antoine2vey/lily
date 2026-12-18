import {
  mockDelegation1,
  mockDelegationPlants,
} from '@lily/api/__tests__/fixtures/delegations'
import { mockUser1, mockUser2 } from '@lily/api/__tests__/fixtures/users'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import type { DelegationRow } from '@lily/api/repositories/delegation.repository'
import { CurrentUser } from '@lily/api/services/auth/middleware.types'
import { getDelegatedTasks } from '@lily/api/services/delegation/endpoints/get-delegated-tasks'
import { Array, Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const caretakerCurrentUser = Layer.succeed(CurrentUser, {
  id: mockUser2.id,
  name: mockUser2.name,
  firstName: null,
  lastName: null,
  email: mockUser2.email,
  createdAt: new Date(),
  updatedAt: new Date(),
  role: 'user' as const,
  status: 'active' as const,
})

const activeDelegation = {
  ...mockDelegation1,
  status: 'active' as const,
  caretakerId: mockUser2.id,
}

const plantsWithFertilization = Array.map(mockDelegationPlants, (p) => ({
  ...p,
  schedules: [
    ...p.schedules,
    {
      careType: 'fertilization' as const,
      frequencyDays: 14,
      lastCareAt: new Date('2024-05-27'),
      nextCareAt: new Date('2024-06-10'),
    },
  ],
}))

const createLayer = (
  currentUser: Layer.Layer<CurrentUser>,
  delegations: DelegationRow[] = [activeDelegation],
  delegationPlants = [
    { delegationId: activeDelegation.id, plantId: 'plant-1' },
    { delegationId: activeDelegation.id, plantId: 'plant-2' },
  ]
) =>
  Layer.mergeAll(
    currentUser,
    createMockDelegationRepository({
      delegations,
      delegationPlants,
      users: [
        { id: mockUser1.id, name: mockUser1.name, image: mockUser1.image },
        { id: mockUser2.id, name: mockUser2.name, image: mockUser2.image },
      ],
      plants: plantsWithFertilization,
    })
  )

describe('getDelegatedTasks', () => {
  it('should return delegated plants for active delegations', async () => {
    const layer = createLayer(caretakerCurrentUser)

    const result = await Effect.runPromise(
      getDelegatedTasks.pipe(Effect.provide(layer))
    )

    expect(result).toHaveLength(2)
  })
})
