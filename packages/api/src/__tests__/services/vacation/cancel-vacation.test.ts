import { createTestPlant } from '@lily/api/__tests__/fixtures/plants'
import type { UserFixture } from '@lily/api/__tests__/fixtures/users'
import { createTestUser } from '@lily/api/__tests__/fixtures/users'
import { createVacationWorld } from '@lily/api/__tests__/mocks/vacation-world'
import type { AbsenceStore } from '@lily/api/contexts/absence/store'
import { cancelVacation } from '@lily/api/services/vacation/endpoints/cancel-vacation'
import { ZoneName } from '@lily/shared'
import { Array, Effect, pipe, References } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const NOW = new Date('2026-08-17T06:00:00.000Z')

const daysFromNow = (days: number): Date =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000)

const setup = (
  users: UserFixture[],
  plants: ReturnType<typeof createTestPlant>[] = [],
  store?: (store: AbsenceStore['Service']) => AbsenceStore['Service']
) => createVacationWorld({ users, plants, store })

const run = <A, E>(effect: Effect.Effect<A, E, never>): Promise<A> =>
  Effect.runPromise(
    effect.pipe(Effect.provideService(References.MinimumLogLevel, 'None'))
  )

describe('cancelVacation', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('should end the vacation when the scheduler activates it just before the cancel takes the account', async () => {
    const user = createTestUser({
      id: 'user-1',
      timezone: ZoneName.make('UTC'),
      careReminders: true,
      vacationStatus: 'scheduled',
      vacationStart: daysFromNow(-1),
      vacationEnd: daysFromNow(6),
    })
    const plant = createTestPlant({ id: 'plant-1', userId: 'user-1' })
    const users = [user]
    const activateOnce = Effect.sync(() => {
      if (users[0]?.vacationStatus === 'scheduled') {
        users[0] = { ...user, vacationStatus: 'active' }
      }
    })
    const { care, layer } = setup(users, [plant], (store) => ({
      ...store,
      lockVacation: (userId, now) =>
        Effect.andThen(activateOnce, store.lockVacation(userId, now)),
    }))

    const state = await run(cancelVacation().pipe(Effect.provide(layer)))

    expect(state).toEqual({ status: 'none', startDate: null, endDate: null })
    expect(users[0]?.vacationStatus).toBe('none')
    expect(
      pipe(
        Array.flatMap(care.moved, (command) => command.moves),
        Array.map((move) => move.plantId),
        Array.dedupe
      )
    ).toEqual([plant.id])
  })
})
