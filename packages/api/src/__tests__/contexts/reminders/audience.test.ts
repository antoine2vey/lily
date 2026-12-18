import {
  createCanopyStore,
  createMockCanopyRepository,
} from '@lily/api/__tests__/mocks/canopy.repository'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { Reminders } from '@lily/api/contexts/reminders'
import type { DelegationRow } from '@lily/api/repositories/delegation.repository'
import type { PlantOwner } from '@lily/shared'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const activeDelegation = (
  ownerId: string,
  caretakerId: string
): DelegationRow => ({
  id: 'delegation-1',
  ownerId,
  caretakerId,
  status: 'active',
  message: null,
  startDate: new Date('2025-01-01'),
  endDate: new Date('2099-12-31'),
  respondedAt: null,
  canceledAt: null,
  completedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
})

const run = (
  owner: PlantOwner,
  layers: {
    delegations?: DelegationRow[]
    delegationPlants?: { delegationId: string; plantId: string }[]
  } = {}
) =>
  Effect.runPromise(
    Reminders.audienceOf({ id: 'plant-1', owner }).pipe(
      Effect.provide(
        Layer.mergeAll(
          createMockDelegationRepository({
            delegations: layers.delegations ?? [],
            delegationPlants: layers.delegationPlants ?? [],
          }),
          createMockCanopyRepository(createCanopyStore())
        )
      )
    )
  )

describe('Reminders.audienceOf', () => {
  it('addresses a personal plant to its owner', async () => {
    expect(await run({ _tag: 'User', userId: 'alex' })).toEqual(['alex'])
  })

  it('addresses a delegated personal plant to the caretaker only', async () => {
    const delegation = activeDelegation('alex', 'lily')
    expect(
      await run(
        { _tag: 'User', userId: 'alex' },
        {
          delegations: [delegation],
          delegationPlants: [
            { delegationId: delegation.id, plantId: 'plant-1' },
          ],
        }
      )
    ).toEqual(['lily'])
  })
})
