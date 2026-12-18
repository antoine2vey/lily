import { createTestPlant, noCare } from '@lily/api/__tests__/fixtures/plants'
import { createInMemoryCare, permitTo } from '@lily/api/__tests__/mocks/care'
import { createInMemoryGCS } from '@lily/api/__tests__/mocks/gcs.service'
import { createMockStoredRefRepository } from '@lily/api/__tests__/mocks/stored-ref.repository'
import { withUserOwner } from '@lily/api/repositories/helpers/plant-owner'
import type { PlantWithRoom } from '@lily/api/repositories/plant.repository'
import { deletePlant } from '@lily/api/services/plants/endpoints/delete-plant'
import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

type Row = ReturnType<typeof createTestPlant>

const asPlantWithRoom = (plant: Row): PlantWithRoom => ({
  ...withUserOwner(plant),
  room: null,
  ownership: 'owned',
  ownerName: null,
  ...noCare,
})

const world = (stored: ReadonlyArray<Row>) => {
  const rows = stored.map((row) => ({ ...row }))
  const care = createInMemoryCare([], { plantRows: rows })
  const gcs = createInMemoryGCS()
  return {
    care,
    gcs,
    rows,
    layer: Layer.mergeAll(
      care.layer,
      gcs.layer,
      createMockStoredRefRepository()
    ),
  }
}

const remove = (seen: PlantWithRoom) =>
  deletePlant(seen, permitTo('delete', seen.id))

describe('deletePlant', () => {
  it('records its folder for the storage consumer and answers before storage', async () => {
    const plant = createTestPlant({ id: 'plant-1' })
    const { care, gcs, layer } = world([plant])
    gcs.objects.plant.add('plants/plant-1/photo.jpg')

    await Effect.runPromise(
      remove(asPlantWithRoom(plant)).pipe(Effect.provide(layer))
    )

    expect({
      storage: care.appendedTo.filter(({ topic }) => topic === 'storage'),
      objects: [...gcs.objects.plant],
    }).toEqual({
      storage: [
        {
          topic: 'storage',
          event: {
            _tag: 'ObjectsReleased',
            scopes: [{ _tag: 'Plant', plantId: 'plant-1' }],
            objects: [],
          },
        },
      ],
      objects: ['plants/plant-1/photo.jpg'],
    })
  })
})
