import { mockWeatherDataModerate } from '@lily/api/__tests__/fixtures/weather'
import {
  CareOnPostgresLive,
  drainOutbox,
} from '@lily/api/__tests__/integration/care-layers'
import { createMockDelegationRepository } from '@lily/api/__tests__/mocks/delegation.repository'
import { createMockEventBus } from '@lily/api/__tests__/mocks/event-bus'
import { createMockWeatherRepository } from '@lily/api/__tests__/mocks/weather.repository'
import { createMockWeatherCache } from '@lily/api/__tests__/mocks/weather-cache'
import { createMockWeatherProvider } from '@lily/api/__tests__/mocks/weather-provider'
import { CareReadsLive } from '@lily/api/contexts/care'
import { ReminderStoreLive } from '@lily/api/contexts/reminders'
import { CanopyRepositoryLive } from '@lily/api/repositories/canopy.repository'
import { CareScheduleRepositoryLive } from '@lily/api/repositories/care-schedule.repository'
import { NotificationRepositoryLive } from '@lily/api/repositories/notification.repository'
import { PlantRepositoryLive } from '@lily/api/repositories/plant.repository'
import { UserRepositoryLive } from '@lily/api/repositories/user.repository'
import type { WeatherContext } from '@lily/api/services/weather/helpers/get-weather-context'
import {
  readjustCareSchedules,
  weatherLocationKey,
  weatherScopes,
} from '@lily/api/services/weather-scheduler/readjust-care-schedules'
import { DrizzleLive, PgLive } from '@lily/db'
import * as schema from '@lily/db/schema'
import { CareDays, Rating, ZoneName } from '@lily/shared'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Array, Clock, DateTime, Effect, Layer } from 'effect'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const { Pool } = pg

const RepositoriesLive = Layer.mergeAll(
  CanopyRepositoryLive,
  CareReadsLive,
  CareScheduleRepositoryLive,
  NotificationRepositoryLive,
  ReminderStoreLive,
  PlantRepositoryLive,
  UserRepositoryLive
).pipe(Layer.provideMerge(DrizzleLive), Layer.provideMerge(PgLive))

const ReadjustLive = CareOnPostgresLive.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      RepositoriesLive,
      createMockDelegationRepository({}),
      createMockEventBus({ publishedEvents: [] }),
      createMockWeatherProvider(),
      createMockWeatherCache(),
      createMockWeatherRepository()
    )
  )
)

const PARIS = ZoneName.make('Europe/Paris')
const LOS_ANGELES = ZoneName.make('America/Los_Angeles')
const LATITUDE = 48.86
const LONGITUDE = 2.35
const FREQUENCY = 7

const neutralWeek: WeatherContext = {
  currentWeather: mockWeatherDataModerate,
  recentHistory: [],
  forecast: Array.makeBy(7, () => mockWeatherDataModerate),
}

const threeDaysAgoAtUtcHour = (hour: number) =>
  DateTime.nowUnsafe().pipe(
    DateTime.subtract({ days: 3 }),
    DateTime.setPartsUtc({ hour, minute: 0, second: 0, millisecond: 0 })
  )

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

describe.skipIf(!process.env.DATABASE_URL_TEST)(
  'The weather readjustment of stored due days - Integration',
  () => {
    let pool: pg.Pool
    let db: ReturnType<typeof drizzle<typeof schema>>

    const wateredPlantOf = async (
      zone: ZoneName,
      wateredAt: DateTime.Utc
    ): Promise<{ userId: string; plantId: string; dueDay: string }> => {
      const [user] = await db
        .insert(schema.users)
        .values({
          email: `readjust-stored-days-${crypto.randomUUID()}@example.com`,
          emailVerified: true,
          timezone: zone,
          weatherEnabled: true,
          latitude: LATITUDE,
          longitude: LONGITUDE,
        })
        .returning()
      if (!user) throw new Error('user insert returned nothing')
      const [plant] = await db
        .insert(schema.plants)
        .values({
          name: 'Monstera',
          userId: user.id,
          humidityRating: Rating.make(50),
          lightingRating: Rating.make(50),
          petToxicityRating: Rating.make(10),
          wateringRating: Rating.make(50),
        })
        .returning()
      if (!plant) throw new Error('plant insert returned nothing')

      const careDay = CareDays.of(wateredAt, zone)
      const dueDay = CareDays.addDays(careDay, FREQUENCY)
      const date = DateTime.toDateUtc(wateredAt)
      await db
        .insert(schema.careLogs)
        .values({ plantId: plant.id, type: 'watering', date, careDay })
      await db.insert(schema.plantCareSchedules).values({
        plantId: plant.id,
        careType: 'watering',
        frequencyDays: FREQUENCY,
        lastCareAt: date,
        nextCareAt: DateTime.toDateUtc(CareDays.startOf(dueDay, zone)),
        dueDay,
      })
      return { userId: user.id, plantId: plant.id, dueDay }
    }

    const moveTo = (userId: string, zone: ZoneName) =>
      db
        .update(schema.users)
        .set({ timezone: zone })
        .where(eq(schema.users.id, userId))

    const readjustUnderNeutralWeather = (
      userId: string,
      zone: ZoneName,
      at?: string
    ) =>
      Effect.runPromise(
        readjustCareSchedules(
          weatherScopes(
            [
              {
                id: userId,
                latitude: LATITUDE,
                longitude: LONGITUDE,
                timezone: zone,
              },
            ],
            []
          ),
          new Map([[weatherLocationKey(LATITUDE, LONGITUDE), neutralWeek]])
        ).pipe(
          Effect.andThen(drainOutbox),
          at === undefined ? (effect) => effect : whenItIs(at),
          Effect.provide(ReadjustLive)
        )
      )

    const storedDueDayOf = async (plantId: string) => {
      const [row] = await db
        .select({ dueDay: schema.plantCareSchedules.dueDay })
        .from(schema.plantCareSchedules)
        .where(eq(schema.plantCareSchedules.plantId, plantId))
      return row?.dueDay
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL_TEST })
      db = drizzle(pool, { schema })
    })

    beforeEach(async () => {
      await db.execute(sql`TRUNCATE TABLE outbox RESTART IDENTITY`)
      await db.execute(sql`TRUNCATE TABLE plants RESTART IDENTITY CASCADE`)
      await db.execute(sql`TRUNCATE TABLE users RESTART IDENTITY CASCADE`)
    })

    afterAll(async () => {
      await db.execute(sql`TRUNCATE TABLE users RESTART IDENTITY CASCADE`)
      await pool.end()
    })

    it.each([
      {
        change: 'stays in Paris',
        from: PARIS,
        to: PARIS,
        wateredAtUtcHour: 12,
      },
      {
        change: 'moves east, from Los Angeles to Paris',
        from: LOS_ANGELES,
        to: PARIS,
        wateredAtUtcHour: 3,
      },
      {
        change: 'moves west, from Paris to Los Angeles',
        from: PARIS,
        to: LOS_ANGELES,
        wateredAtUtcHour: 12,
      },
    ])(
      'leaves the stored due day where it is under neutral weather when the owner $change after a watering',
      async ({ from, to, wateredAtUtcHour }) => {
        const { userId, plantId, dueDay } = await wateredPlantOf(
          from,
          threeDaysAgoAtUtcHour(wateredAtUtcHour)
        )
        await moveTo(userId, to)

        await readjustUnderNeutralWeather(userId, to)

        expect(await storedDueDayOf(plantId)).toBe(dueDay)
      }
    )

    it('leaves a plant due 2026-08-17 overdue on the mornings of 08-18 and 08-20 under neutral weather', async () => {
      const { userId, plantId } = await wateredPlantOf(
        PARIS,
        DateTime.makeUnsafe('2026-08-10T07:00:00Z')
      )

      await readjustUnderNeutralWeather(userId, PARIS, '2026-08-18T04:00:00Z')
      const afterAugust18 = await storedDueDayOf(plantId)
      await readjustUnderNeutralWeather(userId, PARIS, '2026-08-20T04:00:00Z')

      expect({
        afterAugust18,
        afterAugust20: await storedDueDayOf(plantId),
      }).toEqual({ afterAugust18: '2026-08-17', afterAugust20: '2026-08-17' })
    })
  }
)
