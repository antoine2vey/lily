import { createTestNotification } from '@lily/api/__tests__/fixtures/notifications'
import { createTestPlant } from '@lily/api/__tests__/fixtures/plants'
import { createTestUser } from '@lily/api/__tests__/fixtures/users'
import { createVacationWorld } from '@lily/api/__tests__/mocks/vacation-world'
import type { AbsenceStore, Edge } from '@lily/api/contexts/absence/store'
import { pollAndTransitionVacations } from '@lily/api/services/vacation-scheduler/scheduler'
import { type User, ZoneName } from '@lily/shared'
import type { Notification } from '@lily/shared/notification'
import { Array, Effect, Option, pipe, References } from 'effect'
import { describe, expect, it } from 'vitest'

const DAY_MS = 24 * 60 * 60 * 1000

const daysFromNow = (days: number): Date =>
  new Date((Math.floor(Date.now() / DAY_MS) + days) * DAY_MS)

const findUser = (users: User[], id: string) =>
  pipe(
    Array.findFirst(users, (u) => u.id === id),
    Option.getOrNull
  )

const run = <A>(effect: Effect.Effect<A, unknown, never>): Promise<A> =>
  Effect.runPromise(
    effect.pipe(Effect.provideService(References.MinimumLogLevel, 'None'))
  ) as Promise<A>

const withRacingWrite =
  (listed: Edge, afterRead: () => void) =>
  (store: AbsenceStore['Service']): AbsenceStore['Service'] => ({
    ...store,
    dueVacations: (edge, now) =>
      store
        .dueVacations(edge, now)
        .pipe(
          Effect.tap(() =>
            edge === listed ? Effect.sync(afterRead) : Effect.void
          )
        ),
  })

describe('vacation-scheduler', () => {
  it('leaves a vacation canceled between the read and the activation alone', async () => {
    const user = createTestUser({
      id: 'user-1',
      vacationStatus: 'scheduled',
      vacationStart: daysFromNow(-1),
      vacationEnd: daysFromNow(6),
    })
    const users = [user]
    const notifications: Notification[] = [
      createTestNotification({
        id: 'n-care',
        userId: 'user-1',
        type: 'watering_reminder',
        status: 'pending',
      }),
    ]

    const world = createVacationWorld({
      users,
      notifications,
      store: withRacingWrite('start', () => {
        users[0] = {
          ...user,
          vacationStatus: 'none',
          vacationStart: null,
          vacationEnd: null,
        }
      }),
    })

    const tally = await run(
      pollAndTransitionVacations.pipe(Effect.provide(world.layer))
    )

    expect(tally).toEqual({ due: 1, advanced: 0, failed: 0 })
    const after = findUser(users, 'user-1')
    expect(after?.vacationStatus).toBe('none')
    expect(after?.vacationEnd).toBeNull()
    expect(Array.map(notifications, (n) => n.id)).toEqual(['n-care'])
  })

  it('leaves a vacation extended between the read and the end alone', async () => {
    const user = createTestUser({
      id: 'user-1',
      vacationStatus: 'active',
      vacationStart: daysFromNow(-7),
      vacationEnd: daysFromNow(-1),
    })
    const extendedEnd = daysFromNow(5)
    const users = [user]
    const plant = createTestPlant({ id: 'plant-1', userId: 'user-1' })
    const { care, layer } = createVacationWorld({
      users,
      plants: [plant],
      store: withRacingWrite('end', () => {
        users[0] = { ...user, vacationEnd: extendedEnd }
      }),
    })

    const tally = await run(
      pollAndTransitionVacations.pipe(Effect.provide(layer))
    )

    expect(tally).toEqual({ due: 1, advanced: 0, failed: 0 })
    const after = findUser(users, 'user-1')
    expect(after?.vacationStatus).toBe('active')
    expect(after?.vacationEnd).toEqual(extendedEnd)
    expect(care.moved).toEqual([])
  })

  it('starts and ends in one tick a vacation whose start and end both passed', async () => {
    const users = [
      createTestUser({
        id: 'user-1',
        timezone: ZoneName.make('UTC'),
        vacationStatus: 'scheduled',
        vacationStart: daysFromNow(-5),
        vacationEnd: daysFromNow(-2),
      }),
    ]
    const world = createVacationWorld({ users })

    const tally = await run(
      pollAndTransitionVacations.pipe(Effect.provide(world.layer))
    )

    expect(tally).toEqual({ due: 2, advanced: 2, failed: 0 })
    expect(users[0]?.vacationStatus).toBe('none')
    expect(Array.map(world.events, (event) => event._tag)).toEqual([
      'VacationStarted',
      'VacationEnded',
    ])
  })
})
