import {
  type AbsenceOnPostgresLive,
  leaveOnVacation,
  settled,
  tickVacations,
} from '@lily/api/__tests__/integration/absence-layers'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { createMockRateLimiterService } from '@lily/api/__tests__/mocks/rate-limiter.service'
import { createMockCurrentUser } from '@lily/api/__tests__/mocks/session'
import { createMockWeatherRepository } from '@lily/api/__tests__/mocks/weather.repository'
import { createMockWeatherCache } from '@lily/api/__tests__/mocks/weather-cache'
import { createMockWeatherProvider } from '@lily/api/__tests__/mocks/weather-provider'
import { Absence } from '@lily/api/contexts/absence'
import { CareReadsLive } from '@lily/api/contexts/care'
import { ReminderStoreLive } from '@lily/api/contexts/reminders'
import { CanopyRepositoryLive } from '@lily/api/repositories/canopy.repository'
import { CareLogRepositoryLive } from '@lily/api/repositories/care-log.repository'
import { CareScheduleRepositoryLive } from '@lily/api/repositories/care-schedule.repository'
import { DelegationRepositoryLive } from '@lily/api/repositories/delegation.repository'
import { NotificationRepositoryLive } from '@lily/api/repositories/notification.repository'
import { NotificationDeliveryLive } from '@lily/api/repositories/notification-delivery.repository'
import { PlantRepositoryLive } from '@lily/api/repositories/plant.repository'
import { UserRepositoryLive } from '@lily/api/repositories/user.repository'
import { pollAndTransition } from '@lily/api/services/delegation-scheduler/scheduler'
import { updateUserSettings } from '@lily/api/services/user/endpoints/update-user-settings'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { CareDay, DelegationDateError, Rating, ZoneName } from '@lily/shared'
import { failureOf } from '@lily/shared/testing'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  Clock,
  DateTime,
  Effect,
  Exit,
  Layer,
  Option,
  References,
} from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { Pool } = pg

const ServicesLive = Layer.mergeAll(
  PlantRepositoryLive,
  UserRepositoryLive,
  CareScheduleRepositoryLive,
  CareReadsLive,
  DelegationRepositoryLive,
  CanopyRepositoryLive,
  NotificationRepositoryLive,
  ReminderStoreLive,
  NotificationDeliveryLive,
  createMockEventBus(),
  createMockMessageQueue(),
  createMockWeatherProvider(),
  createMockWeatherCache(),
  createMockWeatherRepository()
).pipe(Layer.provideMerge(DrizzleLive), Layer.provideMerge(PgLive))

type Provided =
  | Layer.Success<typeof ServicesLive>
  | Layer.Success<typeof AbsenceOnPostgresLive>

const picked = (day: string) => new Date(`${day}T00:00:00.000Z`)

const whenItIs =
  (instant: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) => {
    const millis = Date.parse(instant)
    const nanos = BigInt(millis) * 1_000_000n
    return Clock.clockWith((live) =>
      Effect.provideService(effect, Clock.Clock, {
        currentTimeMillisUnsafe: () => millis,
        currentTimeMillis: Effect.succeed(millis),
        currentTimeNanosUnsafe: () => nanos,
        currentTimeNanos: Effect.succeed(nanos),
        monotonicTimeNanosUnsafe: () => live.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: live.monotonicTimeNanos,
        sleep: (duration) => live.sleep(duration),
      })
    )
  }

const MIDNIGHTS = {
  'America/Los_Angeles': {
    lastMinuteBeforeJune17: '2024-06-17T06:59:00Z',
    june17: '2024-06-17T07:00:00Z',
    lastMinuteBeforeJune20: '2024-06-20T06:59:00Z',
    june20: '2024-06-20T07:00:00Z',
    farZone: 'Pacific/Kiritimati',
  },
  'Pacific/Kiritimati': {
    lastMinuteBeforeJune17: '2024-06-16T09:59:00Z',
    june17: '2024-06-16T10:00:00Z',
    lastMinuteBeforeJune20: '2024-06-19T09:59:00Z',
    june20: '2024-06-19T10:00:00Z',
    farZone: 'Pacific/Pago_Pago',
  },
} as const

const ZONES = ['America/Los_Angeles', 'Pacific/Kiritimati'] as const

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'A picked day begins and ends at the midnight of its user - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle>

    const user = async (
      name: string,
      zone: string,
      vacation: Pick<
        typeof schema.users.$inferInsert,
        'vacationStatus' | 'vacationStart' | 'vacationEnd'
      > = {}
    ) => {
      const [row] = await db
        .insert(schema.users)
        .values({
          email: `${name}-${Date.now()}@example.com`,
          name,
          emailVerified: true,
          role: 'user',
          status: 'active',
          timezone: ZoneName.make(zone),
          careReminders: true,
          preferredNotificationTime: '09:00',
          ...vacation,
        })
        .returning()
      if (!row) throw new Error(`Failed to create ${name}`)
      return row.id
    }

    const plantDueOn = async (userId: string, day: string) => {
      const [row] = await db
        .insert(schema.plants)
        .values({
          userId,
          createdByUserId: userId,
          name: `due ${day}`,
          health: 'HEALTHY',
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(1),
          wateringRating: Rating.make(3),
        })
        .returning()
      if (!row) throw new Error('Failed to create a plant')
      await db.insert(schema.plantCareSchedules).values({
        plantId: row.id,
        careType: 'watering',
        frequencyDays: 7,
        nextCareAt: picked(day),
        dueDay: CareDay.make(day),
      })
      return row.id
    }

    const resetDb = async () => {
      for (const table of [
        'outbox',
        'notifications',
        'care_delegations',
        'plant_care_schedules',
        'plants',
        'users',
      ]) {
        await db.execute(
          sql.raw(`TRUNCATE TABLE ${table} RESTART IDENTITY CASCADE`)
        )
      }
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
    })

    beforeEach(resetDb)

    afterAll(async () => {
      await resetDb()
      await pool.end()
    })

    const at = <A, E>(instant: string, effect: Effect.Effect<A, E, Provided>) =>
      Effect.runPromiseExit(
        settled(effect).pipe(
          whenItIs(instant),
          Effect.provide(ServicesLive),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      )

    const vacationStatusOf = async (userId: string) => {
      const [row] = await db
        .select({ vacationStatus: schema.users.vacationStatus })
        .from(schema.users)
        .where(eq(schema.users.id, userId))
      return row?.vacationStatus
    }

    const dueDayOf = async (plantId: string) => {
      const [row] = await db
        .select({ dueDay: schema.plantCareSchedules.dueDay })
        .from(schema.plantCareSchedules)
        .where(eq(schema.plantCareSchedules.plantId, plantId))
      return row?.dueDay
    }

    const delegationStatuses = async () => {
      const rows = await db
        .select({ status: schema.careDelegations.status })
        .from(schema.careDelegations)
      return rows.map((row) => row.status)
    }

    it.each([
      ['America/Los_Angeles', '2024-06-17T06:00:00Z'],
      ['Pacific/Pago_Pago', '2024-06-17T10:00:00Z'],
    ])(
      'opens a delegation that starts tomorrow at 23:00 in %s',
      async (zone, elevenPmOnJune16) => {
        const owner = await user('owner', zone)
        const caretaker = await user('caretaker', 'Pacific/Kiritimati')
        const fern = await plantDueOn(owner, '2024-06-18')

        const opened = await at(
          elevenPmOnJune16,
          Effect.flatMap(Absence, (absence) =>
            absence.openDelegation({
              by: owner,
              caretakerId: caretaker,
              start: DateTime.fromDateUnsafe(picked('2024-06-17')),
              end: DateTime.fromDateUnsafe(picked('2024-06-20')),
              message: Option.none(),
              plantIds: [fern],
            })
          )
        )

        expect(opened).toEqual(
          Exit.succeed({ delegationId: expect.any(String) })
        )
        expect(await delegationStatuses()).toEqual(['pending'])
      }
    )

    it('opens a delegation that starts tomorrow in New York once a Paris account follows its device there', async () => {
      const owner = await user('owner', 'Europe/Paris')
      const caretaker = await user('caretaker', 'America/New_York')
      const fern = await plantDueOn(owner, '2024-06-18')
      const sevenPmInNewYork = '2024-06-16T23:00:00Z'
      const openFromNewYork = () =>
        at(
          sevenPmInNewYork,
          Effect.flatMap(Absence, (absence) =>
            absence.openDelegation({
              by: owner,
              caretakerId: caretaker,
              start: DateTime.fromDateUnsafe(picked('2024-06-17')),
              end: DateTime.fromDateUnsafe(picked('2024-06-20')),
              message: Option.none(),
              plantIds: [fern],
            })
          )
        )

      const beforeTheMove = await openFromNewYork()
      const moved = await at(
        sevenPmInNewYork,
        updateUserSettings({
          timezone: ZoneName.make('America/New_York'),
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              createMockCurrentUser({ id: owner }),
              createMockRateLimiterService(),
              CareLogRepositoryLive
            )
          )
        )
      )
      const afterTheMove = await openFromNewYork()

      expect(failureOf(beforeTheMove)).toBeInstanceOf(DelegationDateError)
      expect(Exit.isSuccess(moved)).toBe(true)
      expect(afterTheMove).toEqual(
        Exit.succeed({ delegationId: expect.any(String) })
      )
      expect(await delegationStatuses()).toEqual(['pending'])
    })

    it('refuses a delegation that starts on the day its owner is in', async () => {
      const owner = await user('owner', 'Pacific/Kiritimati')
      const caretaker = await user('caretaker', 'America/Los_Angeles')
      const fern = await plantDueOn(owner, '2024-06-18')

      const opened = await at(
        '2024-06-16T11:00:00Z',
        Effect.flatMap(Absence, (absence) =>
          absence.openDelegation({
            by: owner,
            caretakerId: caretaker,
            start: DateTime.fromDateUnsafe(picked('2024-06-17')),
            end: DateTime.fromDateUnsafe(picked('2024-06-20')),
            message: Option.none(),
            plantIds: [fern],
          })
        )
      )

      expect(failureOf(opened)).toBeInstanceOf(DelegationDateError)
      expect(await delegationStatuses()).toEqual([])
    })

    it('starts a vacation picked for today at once at 01:00 in Pacific/Kiritimati', async () => {
      const ann = await user('ann', 'Pacific/Kiritimati')

      const left = await at(
        '2024-06-16T11:00:00Z',
        leaveOnVacation(ann, {
          start: picked('2024-06-17'),
          end: picked('2024-06-20'),
        })
      )

      expect(Exit.isSuccess(left) && left.value._tag).toBe('Active')
      expect(await vacationStatusOf(ann)).toBe('active')
    })

    it('takes a vacation from today to tomorrow at 23:00 in America/Los_Angeles', async () => {
      const ann = await user('ann', 'America/Los_Angeles')

      const left = await at(
        '2024-06-17T06:00:00Z',
        leaveOnVacation(ann, {
          start: picked('2024-06-16'),
          end: picked('2024-06-17'),
        })
      )

      expect(Exit.isSuccess(left) && left.value._tag).toBe('Active')
      expect(await vacationStatusOf(ann)).toBe('active')
    })

    it('schedules a vacation picked for tomorrow at 23:00 in America/Los_Angeles', async () => {
      const ann = await user('ann', 'America/Los_Angeles')

      const left = await at(
        '2024-06-17T06:00:00Z',
        leaveOnVacation(ann, {
          start: picked('2024-06-17'),
          end: picked('2024-06-18'),
        })
      )

      expect(Exit.isSuccess(left) && left.value._tag).toBe('Scheduled')
      expect(await vacationStatusOf(ann)).toBe('scheduled')
    })

    it.each(ZONES)(
      'starts and ends a vacation at midnight in %s',
      async (zone) => {
        const midnight = MIDNIGHTS[zone]
        const ann = await user('ann', zone, {
          vacationStatus: 'scheduled',
          vacationStart: picked('2024-06-17'),
          vacationEnd: picked('2024-06-20'),
        })
        const dueWhileAway = await plantDueOn(ann, '2024-06-19')
        const dueOnTheReturnDay = await plantDueOn(ann, '2024-06-20')
        const seen: Array<string | undefined> = []
        for (const instant of [
          midnight.lastMinuteBeforeJune17,
          midnight.june17,
          midnight.lastMinuteBeforeJune20,
          midnight.june20,
        ]) {
          await at(instant, tickVacations)
          seen.push(await vacationStatusOf(ann))
        }

        expect(seen).toEqual(['scheduled', 'active', 'active', 'none'])
        expect({
          dueWhileAway: await dueDayOf(dueWhileAway),
          dueOnTheReturnDay: await dueDayOf(dueOnTheReturnDay),
        }).toEqual({
          dueWhileAway: '2024-06-22',
          dueOnTheReturnDay: '2024-06-20',
        })
      }
    )

    it.each(ZONES)(
      'starts and ends a delegation at the midnight of its owner in %s',
      async (zone) => {
        const midnight = MIDNIGHTS[zone]
        const owner = await user('owner', zone)
        const caretaker = await user('caretaker', midnight.farZone)
        const fern = await plantDueOn(owner, '2024-06-18')
        const [delegation] = await db
          .insert(schema.careDelegations)
          .values({
            ownerId: owner,
            caretakerId: caretaker,
            status: 'accepted',
            startDate: picked('2024-06-17'),
            endDate: picked('2024-06-20'),
          })
          .returning()
        if (!delegation) throw new Error('Failed to create delegation')
        await db
          .insert(schema.delegationPlants)
          .values({ delegationId: delegation.id, plantId: fern })
        const seen: Array<ReadonlyArray<string>> = []
        for (const instant of [
          midnight.lastMinuteBeforeJune17,
          midnight.june17,
          midnight.lastMinuteBeforeJune20,
          midnight.june20,
        ]) {
          await at(instant, pollAndTransition)
          seen.push(await delegationStatuses())
        }

        expect(seen).toEqual([
          ['accepted'],
          ['active'],
          ['active'],
          ['completed'],
        ])
      }
    )
  }
)
