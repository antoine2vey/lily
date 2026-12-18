import { mockPlants, noCare } from '@lily/api/__tests__/fixtures/plants'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { withUserOwner } from '@lily/api/repositories/helpers/plant-owner'
import type { PlantWithRoom } from '@lily/api/repositories/plant.repository'
import { findPlantById } from '@lily/api/services/plants/endpoints/find-plant-by-id'
import { Effect, pipe } from 'effect'
import { describe, expect, it } from 'vitest'

const toPlantWithRoom = (
  plant: (typeof mockPlants)[number]
): PlantWithRoom => ({
  ...withUserOwner(plant),
  room: null,
  ownership: 'owned' as const,
  ownerName: null,
  ...noCare,
})

describe('findPlantById (with photos)', () => {
  it('should limit photos to 10 most recent', async () => {
    const manyPhotos = Array.from({ length: 15 }, (_, i) => ({
      id: `photo-${i + 1}`,
      url: `https://example.com/photo${i + 1}.jpg`,
      takenAt: new Date(`2024-01-${String(i + 1).padStart(2, '0')}`),
      plantId: 'plant-1',
    }))

    const layer = createMockPlantRepository({
      plants: mockPlants,
      photos: manyPhotos,
    })

    const plant = toPlantWithRoom(mockPlants[0]!)
    const result = await Effect.runPromise(
      pipe(findPlantById(plant), Effect.provide(layer))
    )

    expect(result.photos).toBeDefined()
    expect(result.photos).toHaveLength(10)
  })
})
