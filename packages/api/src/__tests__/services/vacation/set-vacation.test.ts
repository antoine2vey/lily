import { createTestSchedule } from '@lily/api/__tests__/fixtures/care-schedules'
import { createTestNotification } from '@lily/api/__tests__/fixtures/notifications'
import { createTestPlant } from '@lily/api/__tests__/fixtures/plants'
import type { UserFixture } from '@lily/api/__tests__/fixtures/users'
import { createTestUser } from '@lily/api/__tests__/fixtures/users'
import { createVacationWorld } from '@lily/api/__tests__/mocks/vacation-world'
import type { AbsenceStore } from '@lily/api/contexts/absence/store'
import { setVacation } from '@lily/api/services/vacation/endpoints/set-vacation'
import type { Notification } from '@lily/shared/notification'
import { Array, Effect, Order, pipe, References } from 'effect'
import { describe, expect, it } from 'vitest'

const daysFromNow = (days: number): Date =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000)

const plant = createTestPlant({ id: 'plant-1', userId: 'user-1' })

const worldOf = (
  users: UserFixture[],
  notifications: Notification[] = [],
  currentUserId = 'user-1',
  store?: (store: AbsenceStore['Service']) => AbsenceStore['Service']
) =>
  createVacationWorld({
    users,
    notifications,
    currentUserId,
    store,
    plants: [plant],
    schedules: [
      createTestSchedule({ plantId: plant.id, nextCareAt: daysFromNow(3) }),
    ],
  })

const createLayer = (
  users: UserFixture[],
  notifications: Notification[] = [],
  currentUserId = 'user-1'
) => worldOf(users, notifications, currentUserId).layer

const run = <A, E>(effect: Effect.Effect<A, E, never>): Promise<A> =>
  Effect.runPromise(
    effect.pipe(Effect.provideService(References.MinimumLogLevel, 'None'))
  )

describe('setVacation', () => {
  describe('scheduling', () => {
    it('should delete muted pending notifications on immediate activation but keep social and other users rows', async () => {
      const user = createTestUser({ id: 'user-1' })
      const notifications: Notification[] = [
        createTestNotification({
          id: 'n-care',
          userId: 'user-1',
          plantId: plant.id,
          type: 'watering_reminder',
          status: 'pending',
        }),
        createTestNotification({
          id: 'n-tip',
          userId: 'user-1',
          type: 'daily_tip',
          status: 'pending',
        }),
        createTestNotification({
          id: 'n-social',
          userId: 'user-1',
          type: 'delegation_request',
          status: 'pending',
        }),
        createTestNotification({
          id: 'n-other-user',
          userId: 'caretaker-1',
          type: 'watering_reminder',
          status: 'pending',
        }),
      ]

      await run(
        setVacation(
          {
            startDate: daysFromNow(-1),
            endDate: daysFromNow(7),
          },
          'AnyDay'
        ).pipe(Effect.provide(createLayer([user], notifications)))
      )

      const remainingIds = pipe(
        Array.map(notifications, (n) => n.id),
        Array.sort(Order.String)
      )
      expect(remainingIds).toEqual(['n-other-user', 'n-social'])
    })
  })

  describe('active vacation edits', () => {
    const activeUser = (start: Date, end: Date) =>
      createTestUser({
        id: 'user-1',
        vacationStatus: 'active',
        vacationStart: start,
        vacationEnd: end,
      })

    it('should start a new vacation when the scheduler ends the active one just before the extend takes the account', async () => {
      const start = daysFromNow(-2)
      const user = activeUser(start, daysFromNow(5))
      const newEnd = daysFromNow(10)
      const users = [user]
      const endOnce = Effect.sync(() => {
        if (users[0]?.vacationStatus === 'active') {
          users[0] = {
            ...user,
            vacationStatus: 'none',
            vacationStart: null,
            vacationEnd: null,
          }
        }
      })
      const world = worldOf(users, [], 'user-1', (store) => ({
        ...store,
        lockVacation: (userId, now) =>
          Effect.andThen(endOnce, store.lockVacation(userId, now)),
      }))

      const state = await run(
        setVacation({ startDate: start, endDate: newEnd }, 'AnyDay').pipe(
          Effect.provide(world.layer)
        )
      )

      expect(state).toEqual({
        status: 'active',
        startDate: start,
        endDate: newEnd,
      })
      expect(users[0]?.vacationStatus).toBe('active')
      expect(users[0]?.vacationEnd).toEqual(newEnd)
    })
  })
})
