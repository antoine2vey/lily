import {
  settled,
  tickVacations,
} from '@lily/api/__tests__/integration/absence-layers'
import { careDayOf } from '@lily/api/__tests__/integration/care-rows'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockMessageQueue } from '@lily/api/__tests__/mocks/message-queue'
import { createMockWeatherRepository } from '@lily/api/__tests__/mocks/weather.repository'
import { createMockWeatherCache } from '@lily/api/__tests__/mocks/weather-cache'
import { createMockWeatherProvider } from '@lily/api/__tests__/mocks/weather-provider'
import { CareReadsLive } from '@lily/api/contexts/care'
import { ReminderStoreLive } from '@lily/api/contexts/reminders'
import { CanopyRepositoryLive } from '@lily/api/repositories/canopy.repository'
import { CareScheduleRepositoryLive } from '@lily/api/repositories/care-schedule.repository'
import { DelegationRepositoryLive } from '@lily/api/repositories/delegation.repository'
import {
  NotificationRepository,
  NotificationRepositoryLive,
} from '@lily/api/repositories/notification.repository'
import { NotificationDeliveryLive } from '@lily/api/repositories/notification-delivery.repository'
import { PlantRepositoryLive } from '@lily/api/repositories/plant.repository'
import { UserRepositoryLive } from '@lily/api/repositories/user.repository'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { Rating, ZoneName } from '@lily/shared'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Effect, Layer, References } from 'effect'
import { SqlError, UnknownError } from 'effect/sql/SqlError'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { Pool } = pg

const DAY_MS = 24 * 60 * 60 * 1000

const pickedDay = (daysFromToday: number) =>
  new Date((Math.floor(Date.now() / DAY_MS) + daysFromToday) * DAY_MS)

const injectedFailure = new SqlError({
  reason: new UnknownError({
    cause: new Error('injected'),
    message: 'injected sweep failure',
  }),
})

const SweepAlwaysFails = Layer.effect(
  NotificationRepository,
  Effect.map(NotificationRepository, (repo) =>
    NotificationRepository.of({
      ...repo,
      deletePendingByUserIdAndTypes: () => Effect.fail(injectedFailure),
    })
  )
).pipe(Layer.provide(NotificationRepositoryLive))

const makeLayer = (notifications: typeof NotificationRepositoryLive) =>
  Layer.mergeAll(
    PlantRepositoryLive,
    UserRepositoryLive,
    CareScheduleRepositoryLive,
    CareReadsLive,
    DelegationRepositoryLive,
    CanopyRepositoryLive,
    notifications,
    NotificationDeliveryLive,
    ReminderStoreLive,
    createMockEventBus(),
    createMockMessageQueue(),
    createMockWeatherProvider(),
    createMockWeatherCache(),
    createMockWeatherRepository()
  ).pipe(Layer.provideMerge(DrizzleLive), Layer.provideMerge(PgLive))

const FailingLive = makeLayer(SweepAlwaysFails)
const HealthyLive = makeLayer(NotificationRepositoryLive)

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'Vacation transitions roll back with their side effects - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle>

    const resetDb = async () => {
      await db.execute(sql`TRUNCATE TABLE outbox RESTART IDENTITY`)
      await db.execute(
        sql`TRUNCATE TABLE notifications RESTART IDENTITY CASCADE`
      )
      await db.execute(
        sql`TRUNCATE TABLE plant_care_schedules RESTART IDENTITY CASCADE`
      )
      await db.execute(sql`TRUNCATE TABLE plants RESTART IDENTITY CASCADE`)
      await db.execute(sql`TRUNCATE TABLE users RESTART IDENTITY CASCADE`)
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

    const insertUser = async (
      vacation: Pick<
        typeof schema.users.$inferInsert,
        'vacationStatus' | 'vacationStart' | 'vacationEnd'
      >
    ) => {
      const [row] = await db
        .insert(schema.users)
        .values({
          email: `vacationer-${Date.now()}@example.com`,
          name: 'Vacationer',
          emailVerified: true,
          role: 'user',
          status: 'active',
          timezone: ZoneName.make('UTC'),
          careReminders: true,
          preferredNotificationTime: '09:00',
          ...vacation,
        })
        .returning()
      if (!row) throw new Error('Failed to create user')
      return row
    }

    const tick = (world: typeof HealthyLive) =>
      Effect.runPromise(
        settled(tickVacations).pipe(
          Effect.provide(world),
          Effect.provideService(References.MinimumLogLevel, 'None')
        )
      )

    const currentUser = async (userId: string) => {
      const [row] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, userId))
      return row
    }

    it('rolls the start and its fact back when the pending-row delete fails, and the next tick completes it', async () => {
      const user = await insertUser({
        vacationStatus: 'scheduled',
        vacationStart: pickedDay(-1),
        vacationEnd: pickedDay(6),
      })

      expect(await tick(FailingLive)).toEqual({
        due: 1,
        advanced: 0,
        failed: 1,
      })
      expect((await currentUser(user.id))?.vacationStatus).toBe('scheduled')
      expect(await db.select().from(schema.outbox)).toEqual([])

      expect(await tick(HealthyLive)).toEqual({
        due: 1,
        advanced: 1,
        failed: 0,
      })
      expect((await currentUser(user.id))?.vacationStatus).toBe('active')
    })

    it('rolls the end, the schedule shift, its event and the fact back when the sweep fails, and the next tick completes them', async () => {
      const user = await insertUser({
        vacationStatus: 'active',
        vacationStart: pickedDay(-7),
        vacationEnd: pickedDay(-1),
      })
      const [plant] = await db
        .insert(schema.plants)
        .values({
          userId: user.id,
          name: 'Fern',
          health: 'HEALTHY',
          humidityRating: Rating.make(3),
          lightingRating: Rating.make(3),
          petToxicityRating: Rating.make(1),
          wateringRating: Rating.make(3),
        })
        .returning()
      if (!plant) throw new Error('Failed to create plant')
      const dueMidVacation = new Date(Date.now() - 3 * DAY_MS)
      await db.insert(schema.plantCareSchedules).values({
        plantId: plant.id,
        careType: 'watering',
        frequencyDays: 3,
        nextCareAt: dueMidVacation,
        dueDay: careDayOf(dueMidVacation),
      })
      const nextCareAt = async () => {
        const [row] = await db
          .select({ nextCareAt: schema.plantCareSchedules.nextCareAt })
          .from(schema.plantCareSchedules)
          .where(eq(schema.plantCareSchedules.plantId, plant.id))
        return row?.nextCareAt
      }
      const appended = () =>
        db
          .select({ topic: schema.outbox.topic, event: schema.outbox.event })
          .from(schema.outbox)
          .orderBy(schema.outbox.id)
      const pendingReminders = () =>
        db
          .select({
            userId: schema.notifications.userId,
            type: schema.notifications.type,
          })
          .from(schema.notifications)
          .where(eq(schema.notifications.plantId, plant.id))

      expect(await tick(FailingLive)).toEqual({
        due: 1,
        advanced: 0,
        failed: 1,
      })
      const afterFailure = await currentUser(user.id)
      expect(afterFailure?.vacationStatus).toBe('active')
      expect(afterFailure?.vacationEnd).toEqual(user.vacationEnd)
      expect(await nextCareAt()).toEqual(dueMidVacation)
      expect(await appended()).toEqual([])

      expect(await tick(HealthyLive)).toEqual({
        due: 1,
        advanced: 1,
        failed: 0,
      })
      const afterRerun = await currentUser(user.id)
      expect(afterRerun?.vacationStatus).toBe('none')
      expect(afterRerun?.vacationEnd).toBeNull()
      expect((await nextCareAt())?.getTime()).toBeGreaterThan(Date.now())
      expect(await appended()).toMatchObject([
        {
          topic: 'care',
          event: {
            _tag: 'ScheduleChanged',
            plantId: plant.id,
            careType: 'watering',
            reason: 'vacation',
          },
        },
        {
          topic: 'absence',
          event: {
            _tag: 'VacationEnded',
            userId: user.id,
            start: user.vacationStart?.toISOString(),
            endedAt: user.vacationEnd?.toISOString(),
          },
        },
      ])
      expect(await pendingReminders()).toEqual([
        { userId: user.id, type: 'watering_reminder' },
      ])
    })
  }
)
