import {
  createTestMembership,
  mockCanopyId,
} from '@lily/api/__tests__/fixtures/canopies'
import { createTestSchedule } from '@lily/api/__tests__/fixtures/care-schedules'
import { createTestNotification } from '@lily/api/__tests__/fixtures/notifications'
import { createTestPlant } from '@lily/api/__tests__/fixtures/plants'
import { createTestUser } from '@lily/api/__tests__/fixtures/users'
import {
  createCanopyStore,
  createTestCanopyRow,
} from '@lily/api/__tests__/mocks/canopy.repository'
import { createVacationWorld } from '@lily/api/__tests__/mocks/vacation-world'
import { Absence } from '@lily/api/contexts/absence'
import type { AbsenceStore } from '@lily/api/contexts/absence/store'
import { DueMove } from '@lily/api/contexts/care'
import type { CareScheduleRow } from '@lily/api/repositories/care-schedule.repository'
import type { DelegationRow } from '@lily/api/repositories/delegation.repository'
import { CARE_TYPES, CareDay, ZoneName } from '@lily/shared'
import type { Notification } from '@lily/shared/notification'
import { Array, DateTime, Effect, Option, pipe, References } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const VACATION_START = new Date('2026-08-10T00:00:00.000Z')
const VACATION_END = new Date('2026-08-17T00:00:00.000Z')
const PARIS_MIDNIGHT_OF_THE_END = new Date('2026-08-16T22:00:00.000Z')
const NOW = new Date('2026-08-17T06:00:00.000Z')

const endDueVacations = Effect.flatMap(
  Absence,
  (absence) => absence.advanceVacations
)

const buildScenario = (
  store?: (store: AbsenceStore['Service']) => AbsenceStore['Service']
) => {
  const owner = createTestUser({
    id: 'owner-1',
    timezone: ZoneName.make('Europe/Paris'),
    careReminders: true,
    vacationStatus: 'active',
    vacationStart: VACATION_START,
    vacationEnd: VACATION_END,
  })
  const caretaker = createTestUser({ id: 'caretaker-1', careReminders: true })

  const plantMid = createTestPlant({ id: 'plant-mid', userId: owner.id })
  const plantFuture = createTestPlant({ id: 'plant-future', userId: owner.id })
  const plantDelegated = createTestPlant({
    id: 'plant-delegated',
    userId: owner.id,
  })
  const plantDelegatedFuture = createTestPlant({
    id: 'plant-delegated-future',
    userId: owner.id,
  })
  const plants = [plantMid, plantFuture, plantDelegated, plantDelegatedFuture]

  const schedules: CareScheduleRow[] = [
    createTestSchedule({
      plantId: plantMid.id,
      careType: 'watering',
      nextCareAt: new Date('2026-08-13T00:00:00.000Z'),
    }),
    createTestSchedule({
      plantId: plantFuture.id,
      careType: 'watering',
      nextCareAt: new Date('2026-08-29T00:00:00.000Z'),
    }),
    createTestSchedule({
      plantId: plantDelegated.id,
      careType: 'watering',
      nextCareAt: new Date('2026-08-13T00:00:00.000Z'),
    }),
    createTestSchedule({
      plantId: plantDelegatedFuture.id,
      careType: 'watering',
      nextCareAt: new Date('2026-08-25T00:00:00.000Z'),
    }),
  ]

  const delegation: DelegationRow = {
    id: 'delegation-1',
    ownerId: owner.id,
    caretakerId: caretaker.id,
    status: 'active',
    message: null,
    startDate: new Date('2026-08-01T00:00:00.000Z'),
    endDate: new Date('2026-09-01T00:00:00.000Z'),
    respondedAt: null,
    canceledAt: null,
    completedAt: null,
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    updatedAt: new Date('2026-08-01T00:00:00.000Z'),
  }

  const users = [owner, caretaker]
  const notifications: Notification[] = []
  const { care, layer, events } = createVacationWorld({
    users,
    plants,
    schedules,
    notifications,
    store,
    delegations: [delegation],
    delegationPlants: [
      { delegationId: delegation.id, plantId: plantDelegated.id },
      { delegationId: delegation.id, plantId: plantDelegatedFuture.id },
    ],
  })

  return { owner, caretaker, notifications, users, care, layer, events }
}

const run = <A>(effect: Effect.Effect<A, unknown, never>): Promise<A> =>
  Effect.runPromise(
    effect.pipe(Effect.provideService(References.MinimumLogLevel, 'None'))
  ) as Promise<A>

describe('ending a vacation that is over', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('asks Care to move every care type of each undelegated own plant after the days away in the user timezone', async () => {
    const { care, layer } = buildScenario()

    await run(endDueVacations.pipe(Effect.provide(layer)))

    expect(care.moved).toEqual([
      {
        reason: 'vacation',
        moves: Array.flatMap(['plant-future', 'plant-mid'], (plantId) =>
          Array.map(CARE_TYPES, (careType) => ({
            plantId,
            careType,
            move: DueMove.AfterAbsence({
              since: CareDay.make('2026-08-10'),
              endedAt: DateTime.makeUnsafe(PARIS_MIDNIGHT_OF_THE_END),
              days: 7,
            }),
          }))
        ),
      },
    ])
  })

  it('should reset the vacation state on the user', async () => {
    const { owner, users, layer } = buildScenario()

    await run(endDueVacations.pipe(Effect.provide(layer)))

    const updated = pipe(
      Array.findFirst(users, (u) => u.id === owner.id),
      Option.getOrNull
    )
    expect(updated?.vacationStatus).toBe('none')
    expect(updated?.vacationStart).toBeNull()
    expect(updated?.vacationEnd).toBeNull()
  })

  it('gives the owner back the reminders of their undelegated plants and leaves a delegated plant to its caretaker', async () => {
    const { owner, caretaker, notifications, layer } = buildScenario()
    notifications.push(
      createTestNotification({
        id: 'caretaker-row',
        userId: caretaker.id,
        plantId: 'plant-delegated-future',
        type: 'watering_reminder',
        status: 'pending',
      })
    )

    await run(endDueVacations.pipe(Effect.provide(layer)))

    expect(
      Array.map(notifications, (n) => [n.userId, n.plantId]).sort()
    ).toEqual([
      [caretaker.id, 'plant-delegated-future'],
      [owner.id, 'plant-future'],
    ])
  })

  it('should ask for no second move when the tick runs again after completion', async () => {
    const { care, layer } = buildScenario()

    const first = await run(endDueVacations.pipe(Effect.provide(layer)))
    const second = await run(endDueVacations.pipe(Effect.provide(layer)))

    expect(first).toEqual({ due: 1, advanced: 1, failed: 0 })
    expect(second).toEqual({ due: 0, advanced: 0, failed: 0 })
    expect(care.moved).toHaveLength(1)
  })

  it('should ask for no move when the vacation was extended after the tick listed it', async () => {
    const extendedEnd = new Date('2026-08-24T00:00:00.000Z')
    const { users, care, layer, events } = buildScenario((store) => ({
      ...store,
      dueVacations: (edge, now) =>
        store.dueVacations(edge, now).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              const listed = users[0]
              if (edge === 'end' && listed) {
                users[0] = { ...listed, vacationEnd: extendedEnd }
              }
            })
          )
        ),
    }))

    const tally = await run(endDueVacations.pipe(Effect.provide(layer)))

    expect(tally).toEqual({ due: 1, advanced: 0, failed: 0 })
    expect(care.moved).toEqual([])
    expect(users[0]?.vacationStatus).toBe('active')
    expect(users[0]?.vacationEnd).toEqual(extendedEnd)
    expect(events).toEqual([])
  })

  it('says the vacation ended at its stored end, with the start it had', async () => {
    const { owner, layer, events } = buildScenario()

    await run(endDueVacations.pipe(Effect.provide(layer)))

    expect(events).toEqual([
      {
        _tag: 'VacationEnded',
        userId: owner.id,
        start: VACATION_START,
        endedAt: PARIS_MIDNIGHT_OF_THE_END,
      },
    ])
  })

  it('asks for no move of a Canopy plant, and rebuilds only the member own future reminder', async () => {
    const owner = createTestUser({
      id: 'owner-1',
      timezone: ZoneName.make('Europe/Paris'),
      careReminders: true,
      vacationStatus: 'active',
      vacationStart: VACATION_START,
      vacationEnd: VACATION_END,
    })
    const housemate = createTestUser({ id: 'housemate-1', careReminders: true })
    const members = [
      createTestMembership({ userId: owner.id, role: 'owner' }),
      createTestMembership({ userId: housemate.id }),
    ]
    const sharedMid = createTestPlant({
      id: 'canopy-mid',
      userId: null,
      canopyId: mockCanopyId,
    })
    const sharedFuture = createTestPlant({
      id: 'canopy-future',
      userId: null,
      canopyId: mockCanopyId,
    })
    const schedules = [
      createTestSchedule({
        plantId: sharedMid.id,
        careType: 'watering',
        nextCareAt: new Date('2026-08-13T00:00:00.000Z'),
      }),
      createTestSchedule({
        plantId: sharedFuture.id,
        careType: 'watering',
        nextCareAt: new Date('2026-08-25T00:00:00.000Z'),
      }),
    ]
    const notifications: Notification[] = []
    const { care, layer } = createVacationWorld({
      users: [owner, housemate],
      plants: [sharedMid, sharedFuture],
      schedules,
      memberships: members,
      notifications,
      canopies: createCanopyStore({
        canopies: [createTestCanopyRow({ id: mockCanopyId })],
        members,
        plants: Array.map([sharedMid, sharedFuture], (p) => ({
          id: p.id,
          canopyId: mockCanopyId,
          userId: null,
          remindersEnabled: true,
          diedAt: null,
        })),
      }),
    })

    await run(endDueVacations.pipe(Effect.provide(layer)))

    expect(Array.flatMap(care.moved, (command) => command.moves)).toEqual([])
    expect(
      Array.map(notifications, (n) => [n.userId, n.plantId]).sort()
    ).toEqual([[owner.id, sharedFuture.id]])
  })

  it('gives the member back a Canopy reminder due earlier today', async () => {
    const owner = createTestUser({
      id: 'owner-1',
      timezone: ZoneName.make('UTC'),
      careReminders: true,
      vacationStatus: 'active',
      vacationStart: VACATION_START,
      vacationEnd: VACATION_END,
    })
    const members = [createTestMembership({ userId: owner.id, role: 'owner' })]
    const dueToday = createTestPlant({
      id: 'canopy-today',
      userId: null,
      canopyId: mockCanopyId,
    })
    const midnightToday = new Date('2026-08-17T00:00:00.000Z')
    const schedules = [
      createTestSchedule({
        plantId: dueToday.id,
        careType: 'watering',
        nextCareAt: midnightToday,
      }),
    ]
    const notifications: Notification[] = []
    const { layer } = createVacationWorld({
      users: [owner],
      plants: [dueToday],
      schedules,
      memberships: members,
      notifications,
      canopies: createCanopyStore({
        canopies: [
          createTestCanopyRow({
            id: mockCanopyId,
            timezone: ZoneName.make('UTC'),
          }),
        ],
        members,
        plants: [
          {
            id: dueToday.id,
            canopyId: mockCanopyId,
            userId: null,
            remindersEnabled: true,
            diedAt: null,
          },
        ],
      }),
    })

    await run(endDueVacations.pipe(Effect.provide(layer)))

    expect(
      Array.map(notifications, (n) => [n.userId, n.plantId, n.type])
    ).toEqual([[owner.id, dueToday.id, 'watering_reminder']])
  })
})
