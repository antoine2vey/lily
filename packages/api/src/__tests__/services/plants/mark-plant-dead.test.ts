import { createTestPlant, noCare } from '@lily/api/__tests__/fixtures/plants'
import { createInMemoryCare, permitTo } from '@lily/api/__tests__/mocks/care'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { withUserOwner } from '@lily/api/repositories/helpers/plant-owner'
import type { PlantWithRoom } from '@lily/api/repositories/plant.repository'
import { markPlantDead } from '@lily/api/services/plants/endpoints/mark-plant-dead'
import type { PlantDeathRequest } from '@lily/shared/plant'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

type Row = ReturnType<typeof createTestPlant>

const asPlantWithRoom = (plant: Row): PlantWithRoom => ({
  ...withUserOwner(plant),
  room: null,
  ownership: 'owned' as const,
  ownerName: null,
  ...noCare,
})

const world = (stored: Row) => {
  const rows = [{ ...stored }]
  const care = createInMemoryCare([], { plantRows: rows })
  return {
    care,
    layer: Layer.mergeAll(
      createMockPlantRepository({ plants: rows, sharesPlantsArray: true }),
      care.layer
    ),
  }
}

const bury = (seen: PlantWithRoom, request: PlantDeathRequest, by = 'user-1') =>
  markPlantDead(seen, permitTo('markDead', seen.id, by), request)

describe('markPlantDead', () => {
  it('sets diedAt, cause and note on a living plant', async () => {
    const plant = createTestPlant({ id: 'plant-1', userId: 'user-1' })
    const result = await Effect.runPromise(
      bury(asPlantWithRoom(plant), {
        cause: 'overwatering',
        note: 'Too much love',
      }).pipe(Effect.provide(world(plant).layer))
    )

    expect(result.diedAt).not.toBeNull()
    expect(result.deathCause).toBe('overwatering')
    expect(result.deathNote).toBe('Too much love')
  })
})
