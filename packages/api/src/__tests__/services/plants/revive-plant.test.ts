import { createTestMembership } from '@lily/api/__tests__/fixtures/canopies'
import { createTestPlant, noCare } from '@lily/api/__tests__/fixtures/plants'
import { createInMemoryCanopy } from '@lily/api/__tests__/mocks/canopy'
import {
  createCanopyStore,
  createMockCanopyRepository,
  createTestCanopyRow,
} from '@lily/api/__tests__/mocks/canopy.repository'
import { createInMemoryCare, permitTo } from '@lily/api/__tests__/mocks/care'
import { createMockLimitChecker } from '@lily/api/__tests__/mocks/limit-checker'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import {
  withCanopyOwner,
  withUserOwner,
} from '@lily/api/repositories/helpers/plant-owner'
import type { PlantWithRoom } from '@lily/api/repositories/plant.repository'
import { revivePlant } from '@lily/api/services/plants/endpoints/revive-plant'
import type { CanopyId, PlantOwner } from '@lily/shared'
import { Cause, Effect, Exit, Layer, Option } from 'effect'
import { describe, expect, it } from 'vitest'

type Row = ReturnType<typeof createTestPlant>

const deadPlant = () =>
  createTestPlant({
    id: 'plant-1',
    userId: 'user-1',
    diedAt: new Date('2026-01-01'),
    deathCause: 'underwatering',
    deathNote: 'Forgot it on holiday',
  })

const asPlantWithRoom = (plant: Row): PlantWithRoom => ({
  ...withUserOwner(plant),
  room: null,
  ownership: 'owned' as const,
  ownerName: null,
  ...noCare,
})

const deadCanopyPlant = () =>
  createTestPlant({
    id: 'canopy-plant',
    userId: null,
    canopyId: 'canopy-1',
    createdByUserId: 'user-2',
    diedAt: new Date('2026-01-01'),
    deathCause: 'underwatering',
    deathNote: null,
  })

const asCanopyPlantWithRoom = (plant: Row): PlantWithRoom => ({
  ...withCanopyOwner(plant),
  room: null,
  ownership: 'canopy' as const,
  ownerName: null,
  canopy: { id: 'canopy-1' as CanopyId, name: 'Home' },
  createdBy: null,
  ...noCare,
})

const world = (options: {
  plant: Row
  care?: Parameters<typeof createInMemoryCare>[0]
  plantLimitReached?: boolean | ((owner: PlantOwner) => boolean)
  checkedOwners?: PlantOwner[]
}) => {
  const home = createCanopyStore({
    canopies: [createTestCanopyRow()],
    members: [createTestMembership({ userId: 'user-1' })],
  })
  const rows = [{ ...options.plant }]
  const care = createInMemoryCare(options.care ?? [], { plantRows: rows })
  return {
    care,
    rows,
    layer: Layer.mergeAll(
      createMockPlantRepository({ plants: rows, sharesPlantsArray: true }),
      createMockCurrentUser({ id: 'user-1' }),
      createMockLimitChecker({
        plantLimitReached: options.plantLimitReached ?? false,
        checkedOwners: options.checkedOwners,
      }),
      createMockCanopyRepository(home),
      createInMemoryCanopy(home).layer,
      care.layer
    ),
  }
}

const revived = (seen: PlantWithRoom) =>
  revivePlant(seen, permitTo('revive', seen.id))

const failureTag = (exit: Exit.Exit<unknown, { _tag: string }>) =>
  Exit.isFailure(exit)
    ? Option.map(Cause.findErrorOption(exit.cause), (e) => e._tag)
    : Option.none()

describe('revivePlant', () => {
  it("checks a Canopy revive against the Canopy's limit, not the member's", async () => {
    const plant = deadCanopyPlant()
    const checkedOwners: PlantOwner[] = []
    const result = await Effect.runPromise(
      revived(asCanopyPlantWithRoom(plant)).pipe(
        Effect.provide(
          world({
            plant,
            plantLimitReached: (owner) => owner._tag === 'User',
            checkedOwners,
          }).layer
        )
      )
    )

    expect(result.diedAt).toBeNull()
    expect(checkedOwners).toEqual([{ _tag: 'Canopy', canopyId: 'canopy-1' }])
  })

  it('enforces the plant limit like create does', async () => {
    const plant = deadPlant()
    const { care, rows, layer } = world({ plant, plantLimitReached: true })
    const exit = await Effect.runPromiseExit(
      revived(asPlantWithRoom(plant)).pipe(Effect.provide(layer))
    )

    expect(failureTag(exit)).toEqual(Option.some('LimitExceededError'))
    expect(rows[0]?.diedAt).not.toBeNull()
    expect(care.events).toEqual([])
  })
})
