import { mockCanopyId } from '@lily/api/__tests__/fixtures/canopies'
import { createTestPlant } from '@lily/api/__tests__/fixtures/plants'
import { mockUser1 } from '@lily/api/__tests__/fixtures/users'
import { createInMemoryCanopy } from '@lily/api/__tests__/mocks/canopy'
import {
  createCanopyStore,
  createMockCanopyRepository,
  createTestCanopyRow,
  type MockCanopyStore,
} from '@lily/api/__tests__/mocks/canopy.repository'
import { createInMemoryCare } from '@lily/api/__tests__/mocks/care'
import { createMockCareScheduleRepository } from '@lily/api/__tests__/mocks/care-schedule.repository'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockLimitChecker } from '@lily/api/__tests__/mocks/limit-checker'
import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { notificationMocks } from '@lily/api/__tests__/mocks/notification-table'
import { DeliveringOutboxLive } from '@lily/api/__tests__/mocks/outbox'
import { createMockPlantRepository } from '@lily/api/__tests__/mocks/plant.repository'
import { createMockPlantCreateKeyRepository } from '@lily/api/__tests__/mocks/plant-create-key.repository'
import { createMockRoomRepository } from '@lily/api/__tests__/mocks/room.repository'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { MockSqlClientLive } from '@lily/api/__tests__/mocks/sql-client'
import { createMockUserRepository } from '@lily/api/__tests__/mocks/user.repository'
import { createPlant } from '@lily/api/services/plants/endpoints/create-plant'
import { CanopyNotFoundError, type PlantOwner, Rating } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import { Effect, Exit, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

const alexPlant = createTestPlant({
  id: 'alex-fern',
  userId: 'alex',
  createdByUserId: 'alex',
  roomId: 'alex-room',
})
const sharedByLily = createTestPlant({
  id: 'lily-cactus',
  userId: null,
  canopyId: mockCanopyId,
  createdByUserId: 'lily',
})
const sharedBySam = createTestPlant({
  id: 'sam-ivy',
  userId: null,
  canopyId: mockCanopyId,
  createdByUserId: 'sam',
})

const sharedByAlex = createTestPlant({
  id: 'alex-monstera',
  userId: null,
  canopyId: mockCanopyId,
  createdByUserId: 'alex',
})
const sharerDeleted = createTestPlant({
  id: 'gone-pothos',
  userId: null,
  canopyId: mockCanopyId,
  createdByUserId: null,
})

const home = (): MockCanopyStore =>
  createCanopyStore({
    canopies: [createTestCanopyRow({ id: 'canopy-1' })],
    members: [
      {
        canopyId: mockCanopyId,
        userId: 'alex',
        role: 'owner',
        joinedAt: new Date('2024-01-01'),
      },
      {
        canopyId: mockCanopyId,
        userId: 'lily',
        role: 'member',
        joinedAt: new Date('2024-02-01'),
      },
      {
        canopyId: mockCanopyId,
        userId: 'sam',
        role: 'member',
        joinedAt: new Date('2024-03-01'),
      },
    ],
  })

const world = (options: {
  actor: string
  store?: MockCanopyStore
  checked?: PlantOwner[]
}) => {
  const store = options.store ?? home()
  const plants = [
    alexPlant,
    sharedByLily,
    sharedBySam,
    sharedByAlex,
    sharerDeleted,
  ].map((p) => ({ ...p }))
  const limits = createMockLimitChecker({
    plantLimitReached: false,
    checkedOwners: options.checked,
  })
  const delegations = createMockDelegationRepository()
  const repositories = notificationMocks([]).over(
    Layer.mergeAll(
      createMockPlantRepository({
        plants,
        sharesPlantsArray: true,
        memberships: store.members.map((m) => ({ ...m, canopyName: 'Home' })),
      }),
      createMockPlantCreateKeyRepository(),
      createMockCanopyRepository(store),
      createMockRoomRepository([]),
      delegations,
      createMockCareScheduleRepository(),
      createInMemoryCare([], { plantRows: plants }).layer,
      createMockUserRepository([
        { ...mockUser1, id: options.actor, email: `${options.actor}@x.y` },
      ]),
      createMockEventBus(),
      createMockMessageQueue(),
      limits,
      MockSqlClientLive,
      createMockCurrentUser({ id: options.actor })
    )
  )
  return createInMemoryCanopy(store, [], {
    plants,
    delegations,
    limits,
  }).service.pipe(
    Layer.provideMerge(DeliveringOutboxLive),
    Layer.provideMerge(repositories)
  )
}

describe('createPlant with owner canopy', () => {
  const request = {
    name: 'Shared monstera',
    wateringFrequencyDays: 7,
    luxNeeded: 2000,
    petToxicityRating: Rating.make(1),
    owner: 'canopy' as const,
  }

  it("creates the plant in the caller's Canopy with the caller as creator", async () => {
    const checked: PlantOwner[] = []
    const exit = await Effect.runPromiseExit(
      createPlant(request).pipe(
        Effect.provide(world({ actor: 'lily', checked }))
      )
    )
    expect(Exit.isSuccess(exit)).toBe(true)
    if (!Exit.isSuccess(exit)) return
    expect(exit.value.plant).toMatchObject({
      ownership: 'canopy',
      canopyId: mockCanopyId,
      userId: null,
      createdByUserId: 'lily',
    })
    expect(checked).toEqual([{ _tag: 'Canopy', canopyId: 'canopy-1' }])
  })

  it('needs a Canopy', async () => {
    const store = home()
    store.members.splice(0)
    const exit = await Effect.runPromiseExit(
      createPlant(request).pipe(Effect.provide(world({ actor: 'lily', store })))
    )
    expect(failureOf(exit)).toEqual(new CanopyNotFoundError())
  })
})
