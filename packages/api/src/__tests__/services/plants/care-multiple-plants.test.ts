import { createStubCare } from '@lily/api/__tests__/mocks/care'
import { RecordOutcome, Refusal } from '@lily/api/contexts/care'
import type { CareScheduleRow } from '@lily/api/repositories/care-schedule.repository'
import {
  type IPlantRepository,
  PlantRepository,
} from '@lily/api/repositories/plant.repository'
import { careMultiplePlants } from '@lily/api/services/plants/endpoints/care-multiple-plants'
import { CareDay, CareDays, ZoneName } from '@lily/shared'
import { PlantNotFoundError } from '@lily/shared/errors/plant'
import { failureOf } from '@lily/shared/testing'
import { Array, DateTime, Effect, Layer, Option } from 'effect'
import { describe, expect, it } from 'vitest'
import { mockPlants, type TestPlant } from '../../fixtures/plants'
import { createMockCanopyRepository } from '../../mocks/canopy.repository'
import { createMockDelegationRepository } from '../../mocks/delegation.repository'
import { createMockOutbox } from '../../mocks/outbox'
import { createMockPlantRepository } from '../../mocks/plant.repository'
import { createMockCurrentUser } from '../../mocks/session'
import { MockSqlClientLive } from '../../mocks/sql-client'

const schedulesFromPlants = (plants: TestPlant[]): CareScheduleRow[] =>
  Array.flatMap(plants, (p) =>
    Array.map(p.scheduleSpecs, (s) => ({
      id: `schedule-${p.id}-${s.careType}`,
      plantId: p.id,
      careType: s.careType,
      frequencyDays: s.frequencyDays,
      lastCareAt: s.lastCareAt,
      nextCareAt: s.nextCareAt,
      dueDay: CareDays.of(
        DateTime.makeUnsafe(s.nextCareAt),
        ZoneName.make('UTC')
      ),
      createdAt: new Date(),
      updatedAt: new Date(),
    }))
  )

const plant1 = mockPlants[0]!
const plant2 = mockPlants[1]!
const plant3 = mockPlants[2]! // belongs to user-2

const recorded = (plantId: string) =>
  RecordOutcome.Recorded({
    plantId,
    careLogId: `care-${plantId}`,
    careType: 'watering',
    day: CareDay.make('2026-11-12'),
    dueDay: Option.none(),
  })

const setup = (
  overrides: {
    outcomeOf?: (plantId: string) => RecordOutcome
    reading?: (repo: IPlantRepository) => Partial<IPlantRepository>
  } = {}
) => {
  const plants = [plant1, plant2, plant3]
  const care = createStubCare(overrides.outcomeOf ?? recorded)
  return {
    care,
    layer: Layer.mergeAll(
      Layer.effect(
        PlantRepository,
        Effect.map(PlantRepository, (repo) => ({
          ...repo,
          ...overrides.reading?.(repo),
        }))
      ).pipe(
        Layer.provide(
          createMockPlantRepository({
            plants,
            schedules: schedulesFromPlants(plants),
          })
        )
      ),
      createMockOutbox().layer,
      MockSqlClientLive,
      createMockDelegationRepository(),
      createMockCanopyRepository(),
      createMockCurrentUser({ id: 'user-1' }),
      care.layer
    ),
  }
}

const caring = (
  plantIds: ReadonlyArray<string>,
  test: ReturnType<typeof setup>
) =>
  careMultiplePlants({ plantIds, careType: 'watering' }).pipe(
    Effect.provide(test.layer)
  )

const careFor = (
  plantIds: ReadonlyArray<string>,
  test: ReturnType<typeof setup>
) => Effect.runPromise(caring(plantIds, test))

describe('careMultiplePlants', () => {
  it('records one care for today on every plant the caller may care for', async () => {
    const test = setup()

    const result = await careFor(['plant-1', 'plant-2'], test)

    expect(
      Array.map(result, (r) => [r.plantId, r.success, r.plant?.id])
    ).toEqual([
      ['plant-1', true, 'plant-1'],
      ['plant-2', true, 'plant-2'],
    ])
    expect(test.care.commands).toHaveLength(1)
    expect(test.care.commands[0]).toMatchObject({
      careType: 'watering',
      on: { _tag: 'Today' },
      planStep: { _tag: 'Auto' },
    })
    expect(
      Array.map(test.care.commands[0]?.permits ?? [], (permit) => [
        permit.plantId,
        permit.action,
        permit.actor,
      ])
    ).toEqual([
      ['plant-1', 'care', { _tag: 'User', userId: 'user-1' }],
      ['plant-2', 'care', { _tag: 'User', userId: 'user-1' }],
    ])
  })

  it('answers success: false for a plant of someone else and asks no care for it', async () => {
    const test = setup()

    const result = await careFor(['plant-1', 'plant-3'], test)

    expect(Array.map(result, (r) => [r.plantId, r.success])).toEqual([
      ['plant-1', true],
      ['plant-3', false],
    ])
    expect(
      Array.map(test.care.commands[0]?.permits ?? [], (p) => p.plantId)
    ).toEqual(['plant-1'])
  })

  it('answers success: false for a plant that does not exist', async () => {
    const result = await careFor(['plant-nonexistent'], setup())

    expect(result).toEqual([{ plantId: 'plant-nonexistent', success: false }])
  })

  it('answers success: false for a plant Care skipped', async () => {
    const test = setup({
      outcomeOf: (plantId) =>
        plantId === 'plant-2'
          ? RecordOutcome.Skipped({
              plantId,
              reason: Refusal.AlreadyCared({
                plantId,
                careType: 'watering',
                day: CareDay.make('2026-11-12'),
              }),
            })
          : recorded(plantId),
    })

    const result = await careFor(['plant-1', 'plant-2'], test)

    expect(Array.map(result, (r) => [r.plantId, r.success])).toEqual([
      ['plant-1', true],
      ['plant-2', false],
    ])
  })

  it('answers PlantNotFoundError, not success: false, when a plant it cared for cannot be read', async () => {
    const test = setup({
      reading: () => ({ findWithRoomByIds: () => Effect.succeed([]) }),
    })

    const exit = await Effect.runPromiseExit(caring(['plant-1'], test))

    expect(failureOf(exit)).toEqual(
      new PlantNotFoundError({ plantId: 'plant-1' })
    )
  })
})
